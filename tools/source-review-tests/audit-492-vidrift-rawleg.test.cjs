/* v1.34.492-family — vidrift raw-TLS লেগ + hd সম্পূর্ণ-কাউন্টার। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v492-family: vidrift page race includes a raw-TLS leg; hd search counter complete', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes("throw new Error('vr-raw')"), 'raw-TLS leg present');
  assert.ok(src.includes('Promise.any([vCurl, vDirect, vRaw, vCurlPx, vOwn, vShared])'), '6-leg race (v493: curl+px)');
  assert.ok(src.includes('HD_ST.search++;'), 'hd search counter counted');
  assert.ok(src.includes('HD_ST.searchHit += hit ? 1 : 0;'), 'hd hit counter kept');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 492, 'version >= 492');
});
