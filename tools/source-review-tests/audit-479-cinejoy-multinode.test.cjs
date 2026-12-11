/* v1.34.479-family — CineJoy-only: Vidy-স্তরের multi-node জমা + stale-grace। MM/px/Vidy-core অস্পৃশ্য। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v479-family: cinejoy abundance knobs (freshMs 30min, target >=10, staleGrace)', () => {
  const cj = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy.cjs'), 'utf8');
  assert.ok(cj.includes("CINEJOY_FRESHMS || 1800000"), 'pool freshMs 30min');
  assert.ok(/CINEJOY_TARGET \|\| (1[0-9]|2[0-9]|30)/.test(cj), 'refill target >= 10/server');
  assert.ok(cj.includes("CINEJOY_STALEGRACE || 1200000"), 'staleGrace 20min');
  assert.ok(/Math\.min\((8|12), this\.refiller\.target/.test(cj), 'warm reserve >= 8');
  assert.ok(cj.includes("servingCandidates(server, { excludeIds: [...tried] })"), 'resolveOne stale-grace gate');
  assert.ok(new RegExp("cinejoy-pk-multinode-(?:[1-9][0-9]|[7-9])").test(cj), 'REVISION multinode family');
  assert.ok(!cj.includes("target: 6, parallel: 10, limit: 48"), 'old small refill config gone');
});
test('v479-family: pool stale-grace implementation (real-proof only, cooling excluded)', () => {
  const pool = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy-pk', 'src', 'pool.cjs'), 'utf8');
  assert.ok(pool.includes('staleGraceMs=1200000'), 'default staleGrace 20min');
  assert.ok(pool.includes('servingCandidates(server,{excludeIds=[],exclude=new Set()}={})'), 'servingCandidates');
  assert.ok(/staleLeases:\d/.test(pool), 'staleLeases metric');
  assert.ok(pool.includes('if(!this.fresh(node,server))this.metrics.staleLeases++'), 'lease marks stale use');
  assert.ok(pool.includes('(b.coolUntil||0)<=now&&(n.globalCoolUntil||0)<=now'), 'cooling excluded');
});
test('v479-family: engine uses servingCandidates; no raw/direct fallback', () => {
  const eng = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy-pk', 'src', 'engine.cjs'), 'utf8');
  assert.ok(eng.includes('this.pool.servingCandidates(server,{excludeIds:excludeProxyIds})'), 'engine stale-grace');
  assert.ok(!eng.includes('candidates=this.pool.ready(server).filter'), 'old fresh-only gate gone');
});
test('v479-family: version >= 479; vidy-pool seeding kept', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 479, 'version >= 479');
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(parseInt(String((src.match(/const VERSION = '1\.34\.(\d+)';/) || [])[1] || '0'), 10) >= 479, 'VERSION >= 479');
  assert.ok(src.includes('candidateSource'), 'vidy-pool seeding kept');
});
