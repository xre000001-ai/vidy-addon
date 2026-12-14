/* v1.34.525 — CJ 1st-tap 2-lane hedged extraction (avoids single-lane 6.2s hang -> 11s deadline miss) */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v525-family: CJ uses bounded 2-lane hedged extraction and fast empty warm window', () => {
  const cj = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy.cjs'), 'utf8');
  assert.ok(cj.includes('hedgeDelayMs: 380'), '2-lane hedge delay 380ms');
  assert.ok(cj.includes('(windowMs >= 4000 && availCount >= 2) ? 2 : 1'), 'hedges 2 lanes when >=2 proxies available and window >=4s');
  assert.ok(new RegExp("cinejoy-pk-multinode-(?:[1-9][0-9]|[7-9])").test(cj), 'REVISION multinode family');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 525, 'version >= 525');
});
