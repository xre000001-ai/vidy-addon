/* v1.34.495-family — MM-হাব-মাইগ্রেশন (.bar-ডিফল্ট + লেগ্যাসি-ফলব্যাক)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v495-family: mm hub defaults to migrated .bar host with legacy fallback retry', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(/MMHUB \|\| 'https:\/\/m1\.multimovies\.bar'/.test(src), 'default host migrated to .bar');
  assert.ok(src.includes("MMHUB_ALT"), 'legacy fallback host defined');
  assert.ok(src.includes("MMHUB_ALT + '/api/search?q='"), 'miss-retry uses legacy host');
  assert.ok(src.includes('MMHUB_ST.altHit'), 'alt-hit counter');
  assert.ok(src.includes('altHit = (MMHUB_ST.altHit || 0) + 1'), 'alt-hit increment');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 495, 'version >= 495');
});
