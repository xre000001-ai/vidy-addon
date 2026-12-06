'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../../server.js'),'utf8'),start=src.indexOf('function qToList('),end=src.indexOf('\nfunction decodeCfg(',start),ctx={SERVERS:['miami','boise'],QH:[2160,1080,720,480,360]};
vm.runInNewContext(src.slice(start,end)+';globalThis.parse=parseCfgFromObj;',ctx);
const normal=x=>JSON.parse(JSON.stringify(x));
test('real addon parser accepts CineJoy switch, exact quality arrays and own server exclusions',()=>{const c=normal(ctx.parse({cj:'0',cjq:[1080,2160,1080,999,360],cjsrv:['LIGHT','light','evil','polaris']}));assert.equal(c.cj,0);assert.deepEqual(c.cjq,[1080,2160]);assert.deepEqual(c.cjsrv,['light','polaris']);assert.equal(c.v,1);assert.equal(c.nx,1);assert.equal(c.hm,1);});
test('CineJoy quality selections never rewrite global, MovieBox or HindMovie filter values',()=>{const c=normal(ctx.parse({cjq:[1080],q:[720],nxq:[2160],hmq:[480]}));assert.deepEqual(c.cjq,[1080]);assert.deepEqual(c.q,[720]);assert.deepEqual(c.nxq,[2160]);assert.deepEqual(c.hmq,[480]);});
test('an old configuration keeps CineJoy enabled with empty filters and preserves legacy keys',()=>{const c=normal(ctx.parse({nx:0,hmq:[1080],hml:['hindi']}));assert.equal(c.cj,1);assert.deepEqual(c.cjq,[]);assert.deepEqual(c.cjsrv,[]);assert.equal(c.nx,0);assert.deepEqual(c.hmq,[1080]);assert.deepEqual(c.hml,['hindi']);});
test('query-string comma resolution sets use existing parser semantics and do not become threshold caps',()=>{const c=normal(ctx.parse({cjq:'2160,1080',cjsrv:['nebula']}));assert.deepEqual(c.cjq,[2160,1080]);assert.deepEqual(c.cjsrv,['nebula']);assert.equal(c.srv.length,0);assert.equal(c.rtsrv.length,0);});
test('SRC_CAP_DEF includes lx=12000 alongside nex/tx/cj/dt/mls/mlb and query parser wires remote/dt params',()=>{
  assert(src.includes('nex: 12000, tx: 12000, lx: 12000, cj: 12000'));
  assert(src.includes("dtq: qs.get('dtq')"));
  assert(src.includes('...NEXA_REMOTE_SOURCES, ...TEXA_REMOTE_SOURCES, ...LEXA_REMOTE_SOURCES'));
  const c=normal(ctx.parse({p4u:'0',vgq:'1080,720',khl:['hindi','english'],dtq:'2160,1080',dtl:['japanese'],mlsr:'720'}));
  assert.equal(c.p4u,0);assert.deepEqual(c.vgq,[1080,720]);assert.deepEqual(c.khl,['hindi','english']);assert.deepEqual(c.dtq,[2160,1080]);assert.deepEqual(c.dtl,['japanese']);assert.equal(c.mlsr,720);
});
