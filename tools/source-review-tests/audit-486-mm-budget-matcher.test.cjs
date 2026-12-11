/* v1.34.486-family — MM budget 10800 + VR-blackout 90s + normalized hub-search retry। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v486-family: MM budget, VR blackout scope, matcher retry before neg-cache', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(/MMWOB \|\| 10800/.test(src), 'MM budget 10800');
  assert.ok(src.includes('VR_CF_UNTIL = Date.now() + 90000'), 'VR blackout 90s');
  assert.ok(!src.includes('VR_CF_UNTIL = Date.now() + 300000'), 'old 5-min VR blackout gone');
  const retryAt = src.indexOf("q.replace(/[^\\w\\s]/g, ' ')");
  const negAt = src.indexOf('neg: 1');
  assert.ok(retryAt > 0 && negAt > retryAt, 'normalized retry wired before neg-cache');
  assert.ok(src.includes("encodeURIComponent(q2)"), 'retry query encoded');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 486, 'version >= 486');
});
