/* v1.34.484-family — CJ ready-হেডরুম (target 24, parallel 14, batch 140, cap 4000, reserve 12) + HM window। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v484-family: CJ ready headroom raised; HM window widened', () => {
  const cj = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy.cjs'), 'utf8');
  assert.ok(cj.includes("CINEJOY_TARGET || 24"), 'target 24/server');
  assert.ok(cj.includes('parallel: 14'), 'parallel 14');
  assert.ok(cj.includes("CINEJOY_LIMIT || 140"), 'batch 140');
  assert.ok(cj.includes("CINEJOY_MAXNODES || 4000"), 'cap 4000');
  assert.ok(cj.includes("Math.min(12, this.refiller.target || 4)"), 'warm reserve 12');
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('(Number.isFinite(outer) ? outer : 12000) - 550'), 'hm ceiling SDL-550 (v488: HM 10.8s)');
  assert.ok(!src.includes('? outer : 12000) - 1500'), 'old SDL-1500 gone');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 484, 'version >= 484');
});
