/* v1.34.493-family — vidrift curl+px দ্বৈত-লেগ (ডিসি-ব্লক-নীতি: px-স্ক্র্যাপ, ইউজার-সরাসরি-প্লে)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v493-family: vidrift race includes curl-through-px leg; bounded and validated', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes("throw new Error('vr-curlpx')"), 'curl-px leg present');
  assert.ok(src.includes('Promise.any([vCurl, vDirect, vRaw, vCurlPx, vOwn, vShared])'), '6-leg race');
  assert.ok(src.includes('referer: VR_REF, proxy: c.px'), 'curl uses VR referer via px');
  assert.ok(src.includes('if (!vrValid(t)) throw new Error(\'vr-curlpx\')'), 'validated like other legs');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 493, 'version >= 493');
});
