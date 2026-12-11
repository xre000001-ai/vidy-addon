/* v1.34.487-family — সব MM-ব্ল্যাকআউট 90s-শ্রেণিতে (vidbolt v1.34.442 • VR v1.34.486 • nova v1.34.487)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v487-family: nova blackout 90s; no 5-min MM blackout left anywhere', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('MM_NOVA_CF_UNTIL = Date.now() + 90000'), 'nova blackout 90s');
  assert.ok(!src.includes('MM_NOVA_CF_UNTIL = Date.now() + 300000'), 'old 5-min nova blackout gone');
  assert.ok(!src.includes('VR_CF_UNTIL = Date.now() + 300000'), 'VR blackout stays 90s (v486)');
  assert.ok(!src.includes('MM_VB_CF_UNTIL = Date.now() + 300000'), 'vidbolt blackout stays 90s (v442)');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 487, 'version >= 487');
});
