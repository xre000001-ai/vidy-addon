'use strict';
// Public metadata only: never store playback URLs or stream-card responses.
const {find}=require('./lookup');
const repo='xre000001-ai/vidy-addon';
let current=null,inflight=null,lastAttempt=0,lastError="";
let overlayRows=[],overlayPath='';

function ent(s){
 return String(s||'').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#039;/g,"'");
}
function extractSav(html){
 const h=String(html||''),out=[],seen=new Set();
 const add=(u0,txt,ctx)=>{
  const u=ent(u0);
  const mm=/(?:^|\/\/)(?:www\.)?(savelinks\.me|joya9links\.com)\/view\/([A-Za-z0-9]+)(?:[/?#]|$)/i.exec(u);
  if(!mm)return;
  const host=mm[1].toLowerCase(),id=mm[2],key=host+'/'+id;
  if(seen.has(key))return;seen.add(key);
  const T=String(txt||'');
  let q=(/(\d{3,4})\s*p\b/i.exec(T)||[])[1];
  if(!q&&/\b(4k|2160|uhd)\b/i.test(T))q=2160;
  let ep=0,ep_end=0;
  const C=String(ctx||'');
  const em=[...C.matchAll(/(?<![A-Za-z0-9])(?:episode|epi|ep|e)\s*[-_.: ]?\s*0*(\d{1,4})(?:\s*[-–]\s*(?:e|ep)?0*(\d{1,4}))?(?![0-9])/gi)];
  if(em.length){const last=em[em.length-1];ep=+last[1];ep_end=+(last[2]||last[1]);if(!(ep>0&&ep<3000&&ep_end>=ep&&ep_end<3000))ep=ep_end=0;}
  out.push({id,page:'https://'+host+'/view/'+id,q:q?+q:0,ep,ep_end});
 };
 const re=/<a\b[^>]*\bclass=['"][^'"]*\bDbtn\b[^'"]*['"][^>]*>([\s\S]{0,120}?)<\/a>/gi;
 let m;
 while((m=re.exec(h))){const tag=m[0],href=(/href=['"]([^'"]+)['"]/.exec(tag)||[])[1]||'';const ctx=h.slice(Math.max(0,m.index-400),m.index).replace(/<[^>]+>/g,' ');add(href,m[1].replace(/<[^>]+>/g,' ')+' '+tag.slice(0,160),ctx);}
 if(!out.length){const r1=/href=['"]([^'"]*(?:savelinks\.me|joya9links\.com)\/view\/[^'"]+)['"]/gi;while((m=r1.exec(h)))add(m[1],'','');}
 return out;
}
function filterSavQuality(sav){
 const items=Array.isArray(sav)?sav.filter(Boolean):[];
 if(!items.length)return items;
 const groups=new Map();
 for(const x of items){
  const k=(Number(x.ep)||0)+'|'+(Number(x.ep_end)||0);
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(x);
 }
 const rank=q=>q===720?3:q===480?2:q===360?1:0;
 const out=[];
 for(const grp of groups.values()){
  const unk=grp.filter(x=>!(Number(x.q)||0)).slice(0,2);
  const hi=grp.filter(x=>{const q=Number(x.q)||0;return q===2160||q===1080||q===720;});
  if(hi.length){for(const x of hi)out.push(x);for(const x of unk)out.push(x);}
  else{
   const labeled=grp.filter(x=>(Number(x.q)||0)>0);
   if(labeled.length){
    let best=labeled[0];
    for(const x of labeled)if(rank(Number(x.q)||0)>rank(Number(best.q)||0))best=x;
    out.push(best);
    for(const x of unk)out.push(x);
   }else{
    for(const x of grp.slice(0,2))out.push(x);
   }
  }
 }
 return out;
}
function normalizePost(p){
 if(!p||!Number.isSafeInteger(Number(p.id)))return null;
 const id=Number(p.id);
 const rawTitle=p.title&&typeof p.title==='object'?p.title.rendered:p.title;
 const title=ent(rawTitle||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
 if(!title)return null;
 const rawHtml=(p.content&&typeof p.content==='object'?p.content.rendered:null)||p.html||'';
 const rawSav=Array.isArray(p._sav)&&p._sav.length?p._sav.map(s=>({id:String(s.id||'').replace(/^joya9links\.com\//,''),page:String(s.id||'').startsWith('joya9links.com/')?'https://joya9links.com/view/'+String(s.id).split('/').pop():(s.page||'https://savelinks.me/view/'+s.id),q:Number(s.q)||0,ep:Number(s.ep)||0,ep_end:Number(s.ep_end)||0})).filter(s=>s.id):(Array.isArray(p.sav)&&p.sav.length?p.sav:extractSav(rawHtml));
 const sav=filterSavQuality(rawSav);
 if(!sav.length)return null;
 return {id,title,url:String(p.link||p.url||''),date:String(p.date||''),sav};
}
function mergeOverlay(baseRows){
 if(!overlayRows.length)return baseRows;
 const byId=new Map();
 for(const r of baseRows)if(r&&Number.isSafeInteger(r.id))byId.set(r.id,r);
 for(const r of overlayRows)if(r&&Number.isSafeInteger(r.id))byId.set(r.id,r);
 return [...byId.values()];
}
// Last known good immutable metadata snapshot: protects cold starts from GitHub outages.
// It is discovery-only; signed playback links are never stored here.
try {
 const fs=require('node:fs'),zlib=require('node:zlib'),path=require('node:path');
 overlayPath=path.join(__dirname,'live_index_overlay.json');
 try{
  const ov=JSON.parse(fs.readFileSync(overlayPath,'utf8'));
  if(Array.isArray(ov))overlayRows=ov.map(normalizePost).filter(Boolean).slice(-4000);
 }catch(_){}
 const seed=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname,'bootstrap.json.gz'))).toString('utf8'));
 if(seed.schema===1 && /^[a-f0-9]{40}$/.test(seed.sha||'') && Array.isArray(seed.rows) && seed.rows.length>=100 && seed.rows.every(r=>r && Number.isSafeInteger(r.id) && typeof r.title==='string' && Array.isArray(r.sav)))
  current={rows:mergeOverlay(seed.rows.map(r=>({id:r.id,title:r.title,url:r.url,sav:r.sav}))),mirrors:seed.mirrors && typeof seed.mirrors==='object'?seed.mirrors:{},sha:seed.sha,at:0,bootstrap:true};
} catch (_) { /* Online load and live search still work without a local snapshot. */ }
if(!current && overlayRows.length) current={rows:overlayRows.slice(),mirrors:{},sha:'overlay-only',at:0,bootstrap:true};

function ingest(posts){
 if(!Array.isArray(posts)||!posts.length)return 0;
 let added=0;
 const ovMap=new Map(overlayRows.map(r=>[r.id,r]));
 const curMap=current?new Map(current.rows.map(r=>[r.id,r])):null;
 for(const raw of posts){
  const row=normalizePost(raw);if(!row)continue;
  const slim={id:row.id,title:row.title,url:row.url,sav:row.sav};
  const prev=ovMap.get(row.id)||(curMap&&curMap.get(row.id));
  if(prev && prev.sav.length===row.sav.length && prev.title===row.title)continue;
  ovMap.set(row.id,slim);
  if(curMap)curMap.set(row.id,slim);
  added++;
 }
 if(!added)return 0;
 overlayRows=[...ovMap.values()].sort((a,b)=>b.id-a.id).slice(0,4000);
 if(curMap)current.rows=[...curMap.values()];
 else current={rows:overlayRows.slice(),mirrors:{},sha:'overlay-only',at:Date.now(),bootstrap:true};
 if(overlayPath)try{require('node:fs').writeFileSync(overlayPath,JSON.stringify(overlayRows));}catch(_){}
 return added;
}

async function load(){
 const shaRes=await fetch('https://api.github.com/repos/'+repo+'/commits/mls-index-sandbox-data',{headers:{'User-Agent':'Vidy-MLSBD-Index','Accept':'application/vnd.github+json'},signal:AbortSignal.timeout(7000)});
 if(!shaRes.ok)throw Error('index reference unavailable');
 const sha=(await shaRes.json()).sha;if(!/^[a-f0-9]{40}$/.test(sha||''))throw Error('invalid index revision');
 if(current && !current.bootstrap && current.sha===sha){current.at=Date.now();return current;}
 const base='https://raw.githubusercontent.com/'+repo+'/'+sha+'/data/';
 const get=async file=>{const r=await fetch(base+file,{signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('index shard unavailable');return r.json()};
 const manifest=await get('manifest.json');
 if(manifest.schema!==1||!Number.isInteger(manifest.posts)||manifest.posts<100||!Array.isArray(manifest.shards)||manifest.shards.length!==16)throw Error('invalid index manifest');
 const rows=[];
 for(let b=0;b<16;b+=4){
  const batch=await Promise.all([0,1,2,3].map(j=>{const i=b+j;if(manifest.shards[i].file!=='s'+String(i).padStart(2,'0')+'.json')throw Error('invalid shard name');return get(manifest.shards[i].file);}));
  for(const arr of batch){
   if(!Array.isArray(arr))throw Error('incomplete index');
   for(const r of arr){
    if(!r||!Number.isSafeInteger(r.id)||typeof r.title!=='string'||!Array.isArray(r.sav))throw Error('invalid indexed post');
    rows.push({id:r.id,title:r.title,url:r.url,sav:r.sav});
   }
  }
 }
 if(rows.length!==manifest.posts)throw Error('incomplete index');
 // Optional mirror metadata, pinned to the same immutable revision.
 const mirrorData=await get('mirrors.json');
 if(!mirrorData || typeof mirrorData!=='object' || Array.isArray(mirrorData) || (Number.isInteger(manifest.mirror_sets) && Object.keys(mirrorData).length!==manifest.mirror_sets))throw Error('incomplete mirror index');
 const mirrors=mirrorData;
 current={rows:mergeOverlay(rows),mirrors,sha,at:Date.now()};
 if(typeof global.gc==='function')setTimeout(()=>{try{global.gc();}catch(_){}},50).unref?.();
 return current;
}
function start(){
 if(inflight || Date.now()-lastAttempt<(current && !current.bootstrap?120000:15000) || (current && Date.now()-current.at<300000))return inflight;
 lastAttempt=Date.now();inflight=load().then(v=>{lastError='';return v}).catch(e=>{lastError=String(e && e.message || e).slice(0,160);return null}).finally(()=>{inflight=null});return inflight;
}
async function candidates(names,year,type,season,episode,waitMs=1000){
 const p=start();
 if(!current && p)await Promise.race([p,new Promise(r=>setTimeout(r,Math.max(0,Math.min(1500,waitMs))))]);
 if(!current)return [];
 const byId=new Map();
 for(const name of names||[]){
  for(const r of find(current.rows,{name,year,type,season:Number(season||1),episode:Number(episode||1)}))byId.set(r.id,r);
 }
 return [...byId.values()].sort((a,b)=>b.id-a.id).slice(0,12).map(r=>({id:r.id,title:r.title,link:r.url,html:'',date:'',_indexed:true,_sav:filterSavQuality(r.sav).filter(s=>!s.page || s.page==='https://savelinks.me/view/'+s.id || s.page==='https://joya9links.com/view/'+s.id).map(s=>({id:(String(s.page||'').startsWith('https://joya9links.com/view/')?'joya9links.com/':'')+s.id,q:Number(s.q)||0,ep:Number(s.ep)||0,ep_end:Number(s.ep_end)||0}))})).filter(p=>p._sav.length);
}
function mirror(id){
 const entry=current && current.mirrors && current.mirrors[id];
 const maxAge=current && current.bootstrap?365*86400:90*86400;
 if(!entry || !Array.isArray(entry.pages) || !Number.isFinite(entry.checked) || (Date.now()/1000-entry.checked)>maxAge || entry.checked>Date.now()/1000+300)return null;
 const out={gd:[],mcl:[],gdx:[],hub:[],hosts:[]};
 for(const raw of entry.pages){try{const u=new URL(raw);const h=u.hostname.toLowerCase();if(u.protocol!=='https:'||u.search||u.hash)continue;
  if(h==='gdxfiles.com' && /^\/file\/[a-z0-9]+\/?$/i.test(u.pathname))out.gdx.push(u.href);
  else if(/(^|\.)(gdflix|ddff?lix|gdlink)\.[a-z.]+$/i.test(h)&&/^\/file\/[a-z0-9]+\/?$/i.test(u.pathname))out.gd.push(u.href);
  else if(/(^|\.)(multicloudlinks|multidownload|fsldownload)\.[a-z.]+$/i.test(h)&&/^\/view\/[a-z0-9]+\/?$/i.test(u.pathname))out.mcl.push(u.href);
  else if(/(^|\.)hubcloud\.[a-z.]+$/i.test(h)&&/^\/(?:video|drive)\/[a-z0-9_-]+\/?$/i.test(u.pathname))out.hub.push(u.href);
 }catch(_){}}
 if(!(out.gd.length||out.gdx.length||out.mcl.length||out.hub.length))return null;
 out.hosts=[...new Set([...out.gd,...out.gdx,...out.mcl,...out.hub].map(u=>new URL(u).hostname))];return out;
}
function stats(){return {posts:current?current.rows.length:0,overlay:overlayRows.length,mirrors:current?Object.keys(current.mirrors||{}).length:0,revision:current?current.sha.slice(0,12):'',ageSeconds:current&&current.at?Math.round((Date.now()-current.at)/1000):null,bootstrap:!!(current&&current.bootstrap),loading:!!inflight,error:lastError};}
module.exports={candidates,start,stats,mirror,ingest,extractSav};
