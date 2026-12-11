/* v1.34.483-family — CJ mass (cap ≥3000, target ≥16) + HDHub4u ১ম-ট্যাপ (PXRACE 24, HDDRVMS 4200)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v483-family: CJ mass restored with rank+prune intact', () => {
  const cj = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy.cjs'), 'utf8');
  assert.ok(/CINEJOY_MAXNODES \|\| (3|4)000/.test(cj), 'pool cap >= 3000');
  assert.ok(/CINEJOY_TARGET \|\| (1[6-9]|2[0-9]|30)/.test(cj), 'refill target >= 16/server');
  assert.ok(cj.includes("pool.prune({ room: Math.min(1200, Math.floor(addresses.length / 3)) })"), 'prune kept');
  assert.ok(cj.includes("CINEJOY_FRESHMS || 1800000"), 'freshMs 30min kept');
  const pool = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy-pk', 'src', 'pool.cjs'), 'utf8');
  assert.ok(pool.includes('proof.at)/1000*2+'), 'speed-first rank intact');
  assert.ok(pool.includes('if(count>=this.maxNodes)break;'), 'add cap intact');
});
test('v483-family: hd first-tap rescue (PXRACE 24, HDDRVMS 4200)', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('Number(process.env.PXRACE_MAX || 24)'), 'PXRACE 24');
  assert.ok(!src.includes('PXRACE_MAX || 16)'), 'old 16 gone');
  assert.ok(src.includes('Number(process.env.HDDRVMS || 4200)'), 'drive budget 4200');
  assert.ok(!src.includes('HDDRVMS || 3400'), 'old 3400 gone');
});
