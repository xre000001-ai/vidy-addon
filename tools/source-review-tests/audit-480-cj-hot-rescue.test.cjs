/* v1.34.480-family — CJ hot-title rescue: ১ম চেষ্টা window*0.64 (≤6200ms), ২য় ≤3800ms। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v480-family: CJ attempt ladder widened; everything else untouched', () => {
  const cj = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy.cjs'), 'utf8');
  assert.ok(cj.includes("windowMs >= 4000 ? 6200 : 4400"), 'first budget window*0.64 cap 6200');
  assert.ok(cj.includes('Math.min(3800, Math.max(20, Math.floor(windowMs * 0.38)))'), 'second budget cap 3800');
  assert.ok(!cj.includes('? 3400 : 4400'), 'old 3400 slice gone');
  assert.ok(!cj.includes('Math.min(3200, Math.max(20'), 'old 3200 slice gone');
  assert.ok(cj.includes('maxLanes: 1'), 'single-lane per attempt contract kept');
  assert.ok(new RegExp("cinejoy-pk-multinode-(?:[1-9][0-9]|[7-9])").test(cj), 'REVISION multinode family');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 480, 'version >= 480');
});
