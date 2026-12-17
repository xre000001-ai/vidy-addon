'use strict';
const {SERVERS}=require('./protocol.cjs'),{SAMPLES}=require('./samples.cjs'),{publicError,PKError}=require('./errors.cjs');
class Refiller{
 constructor(engine,{target=2,limit=10,parallel=2,intervalMs=90000,refreshBeforeMs=120000,budgetMs=65000}={}){
  this.engine=engine;Object.assign(this,{target,limit,parallel,intervalMs,refreshBeforeMs,budgetMs});this.cursor=0;this.pending=null;this.timer=null;this.controller=null;this.last=null;
  this.foregrounds=new Set();this.active=new Map();this.lastTried=new Map();this.sequence=0;this.singleTurn=0;this.queued=false;this.closed=false;
  this.serverHealth=new Map();this.serverHadSuccess=new Set();this.unseen5xx=new Map();
 }
 serverCooled(server,now=this.engine.pool.clock()){const h=this.serverHealth.get(server);return !!(h&&h.coolUntil>now);}
 noteServerOk(server){this.serverHadSuccess.add(server);this.unseen5xx.delete(server);this.serverHealth.set(server,{streak:0,coolUntil:0});}
 noteServerFail(server,err){
  const code=String(err&&err.code||'');
  // Proxy-tunnel timeouts/502s on unverified public candidates are proxy faults,
  // never evidence that the upstream CineJoy server should pause for 15 minutes.
  if(err?.stage==='api'&&err?.sourceStatus&&/^HTTP_5\d\d$/.test(code)&&!this.serverHadSuccess.has(server)){
   this.unseen5xx.set(server,(this.unseen5xx.get(server)||0)+1);
  }
  if(!this.serverHadSuccess.has(server)||err?.stage!=='api'||!err?.sourceStatus||!/^HTTP_5\d\d$/.test(code))return;
  const now=this.engine.pool.clock(),h=this.serverHealth.get(server)||{streak:0,coolUntil:0};
  h.streak+=1;
  if(h.streak>=10){h.streak=0;h.coolUntil=now+45000;}
  this.serverHealth.set(server,h);
 }
 youngMs(){const p=this.engine.pool;return p.freshMs-Math.min(this.refreshBeforeMs,p.freshMs/2);}
 need(server){if(this.serverCooled(server))return false;const p=this.engine.pool,now=p.clock();return p.ready(server,{includeBusy:true}).filter(n=>now-n.servers[server].proof.at<this.youngMs()).length<this.target;}
 due(node,server,now=this.engine.pool.clock()){
  const p=this.engine.pool;return (node.servers[server]?.coolUntil||0)<=now&&(!p.fresh(node,server,now)||now-node.servers[server].proof.at>=this.youngMs());
 }
 warming(server,exclude=new Set()){
  // This is readiness observation, never a foreground-triggered trainer.
  // Only a live task in OUR current batch may justify bounded waiting. The
  // same candidate can still verify later servers in that task's server loop.
  if(!SERVERS.includes(server)||this.closed||!this.pending||!this.controller||this.controller.signal.aborted)return false;
  const pool=this.engine.pool,now=pool.clock();
  return [...this.active.values()].some(task=>!exclude.has(task.node.id)&&!task.controller.signal.aborted&&(task.node.globalCoolUntil||0)<=now&&!pool.fresh(task.node,server,now)&&this.due(task.node,server,now));
 }
 protected(node,server){
  const pool=this.engine.pool;if(!pool.fresh(node,server))return false;
  // Leave the last available serving endpoint to traffic. Do not suppress the
  // cold verification that must create an independent server's first proof.
  for(const request of this.foregrounds)for(const s of request)if(pool.fresh(node,s)&&pool.ready(s).length<=3)return true;
  return false;
 }
 enterForeground(servers){
  const request=SERVERS.filter(s=>servers.includes(s)),pool=this.engine.pool;this.foregrounds.add(request);let yielded=0,released=false;
  // Include leased proofs when deciding whether a refresh can safely yield.
  // Never cancel cold/partial-pool warming, and never cancel the whole batch.
  if(request.length&&request.some(s=>pool.ready(s,{includeBusy:true}).length)){
   for(const task of this.active.values()){
    if(!task.controller.signal.aborted&&pool.fresh(task.node,task.server)&&request.some(s=>pool.fresh(task.node,s)&&(!pool.ready(s).some(n=>n.id!==task.node.id)||pool.ready(s).length<=4))){
     task.controller.abort(new PKError('LOCAL_FOREGROUND','Yield blocking CineJoy refresh'));yielded++;
    }
   }
  }
  return {yielded,release:()=>{if(!released){released=true;this.foregrounds.delete(request);}}};
 }
 jobs(){
  const pool=this.engine.pool,now=pool.clock(),needed=SERVERS.filter(s=>this.need(s)),known=[],seeded=[],freshFeed=[],unknown=[];
  for(const id of this.lastTried.keys())if(!pool.nodes[id])this.lastTried.delete(id);
  for(const n of Object.values(pool.nodes)){
   if(pool.busy.has(n.id)||(n.globalCoolUntil||0)>now||!needed.some(s=>this.due(n,s,now)))continue;
   if(Object.values(n.servers).some(b=>b.proof))known.push(n);
   else if(Array.isArray(n.sources)&&n.sources.includes('vidy-pool-seed')&&!Object.values(n.servers).some(b=>b.fail>0)&&!this.lastTried.has(n.id))seeded.push(n);
   else if(Array.isArray(n.sources)&&n.sources.includes('fresh public candidate feed')&&!Object.values(n.servers).some(b=>b.fail>0)&&!this.lastTried.has(n.id))freshFeed.push(n);
   else unknown.push(n);
  }
  const totalUnknown=seeded.length+freshFeed.length+unknown.length;
  const speed=n=>Math.min(...Object.values(n.servers).map(b=>b.ewmaMs||1e9));
  known.sort((a,b)=>(this.lastTried.get(a.id)||0)-(this.lastTried.get(b.id)||0)||speed(a)-speed(b));
  // Reserve exploration slots, including an early slot before slow known nodes
  // can exhaust the batch deadline. Untested live-feed addresses go before static seeds.
  const explore=totalUnknown?Math.min(totalUnknown,known.length?(this.limit===1?this.singleTurn++%2:Math.max(1,Math.floor(this.limit/3))):this.limit):0;
  const selectedKnown=known.slice(0,this.limit-explore),take=Math.min(totalUnknown,this.limit-selectedKnown.length),selectedUnknown=seeded.slice(0,take);
  for(let i=0;i<take-selectedUnknown.length&&i<freshFeed.length;i++)selectedUnknown.push(freshFeed[i]);
  const rem=take-selectedUnknown.length;
  for(let i=0;i<rem&&unknown.length;i++)selectedUnknown.push(unknown[(this.cursor+i)%unknown.length]);this.cursor+=rem;
  const jobs=[];while(selectedKnown.length||selectedUnknown.length){if(selectedKnown.length)jobs.push(selectedKnown.shift());if(selectedUnknown.length)jobs.push(selectedUnknown.shift());}
  return jobs;
 }
 tick(){if(this.closed)return Promise.resolve(null);if(this.pending){this.queued=true;return this.pending;}return this.run();}
 run(){
  if(this.closed)return Promise.reject(new PKError('LOCAL_CLOSED','Refiller stopped'));if(this.pending)return this.pending;
  this.pending=this._run().finally(()=>{
   this.pending=null;this.controller=null;
   // A bounded batch can slightly exceed the interval. Coalesce an overlapping
   // tick once, rather than silently idling for the entire next interval.
   if(this.queued&&!this.closed){this.queued=false;this.run().catch(e=>{this.last={at:Date.now(),error:publicError(e)};});}
  });return this.pending;
 }
 async _run(){
  const pool=this.engine.pool,jobs=this.jobs(),began=Date.now(),rows=[];let next=0;
  const controller=this.controller=new AbortController(),signal=controller.signal,timer=setTimeout(()=>controller.abort(new PKError('LOCAL_DEADLINE','Refill batch deadline')),this.budgetMs);timer.unref?.();
  try{
   const workers=await Promise.allSettled(Array.from({length:this.parallel},async()=>{
    while(next<jobs.length&&!signal.aborted&&SERVERS.some(s=>this.need(s))){
     const n=jobs[next++],row={proxyId:n.id,servers:{}};
     // Foreground work may have changed leases or cooldowns since jobs() ran.
     if(pool.busy.has(n.id)||(n.globalCoolUntil||0)>pool.clock())continue;
     const counts=Object.fromEntries(SERVERS.map(s=>[s,pool.ready(s,{includeBusy:true}).length])),order=SERVERS.slice().sort((a,b)=>(((this.unseen5xx.get(a)||0)>=5?1:0)-((this.unseen5xx.get(b)||0)>=5?1:0))||(counts[a]-counts[b]));
     for(const server of order){
      if(signal.aborted||(n.globalCoolUntil||0)>pool.clock())break;
      if(pool.busy.has(n.id)||!this.need(server)||!this.due(n,server)||this.protected(n,server))continue;
      if((this.unseen5xx.get(server)||0)>=5&&rows.length>=3)continue;
      const task={node:n,server,refresh:pool.fresh(n,server),controller:new AbortController()};this.active.set(n.id,task);this.lastTried.set(n.id,++this.sequence);
      const probeTimeout=this.verifyTimeoutMs||(pool.ready(server,{includeBusy:true}).length?6800:5400);
      try{const proof=await this.engine.verify(n.proxy,server,SAMPLES[0],{signal:AbortSignal.any([signal,task.controller.signal]),timeout:probeTimeout});this.noteServerOk(server);row.servers[server]={verified:true,ms:proof.ms};}
      catch(e){this.noteServerFail(server,e);row.servers[server]={verified:false,...publicError(e)};}
      finally{this.active.delete(n.id);}
     }
     if(Object.keys(row.servers).length){rows.push(row);pool.save();}
    }
   }));
   // Keep single-flight ownership and the deadline until every verifier drains,
   // including when one worker encounters a local persistence failure.
   const failed=workers.find(r=>r.status==='rejected');if(failed)throw failed.reason;
   this.last={at:Date.now(),elapsedMs:Date.now()-began,attempted:rows.length,rows,pool:pool.summary()};return this.last;
  }finally{clearTimeout(timer);}
 }
 start(){if(this.timer||this.closed)return;this.timer=setInterval(()=>{this.tick().catch(e=>{this.last={at:Date.now(),error:publicError(e)};});},this.intervalMs);this.timer.unref?.();}
 status(){return{enabled:!!this.timer,running:!!this.pending,queued:this.queued,targetPerServer:this.target,intervalMs:this.intervalMs,refreshBeforeMs:this.refreshBeforeMs,activeVerifications:this.active.size,foregroundRequests:this.foregrounds.size,last:this.last?{at:this.last.at,elapsedMs:this.last.elapsedMs,attempted:this.last.attempted,error:this.last.error}:null};}
 async close(){this.closed=true;this.queued=false;clearInterval(this.timer);this.timer=null;this.controller?.abort(new PKError('ABORTED','Refiller stopped'));if(this.pending)await this.pending.catch(()=>{});}
}
module.exports={Refiller};
