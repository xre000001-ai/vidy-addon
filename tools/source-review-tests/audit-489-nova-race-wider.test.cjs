/* v1.34.489-family — nova px-রেস চওড়া (10px, 4.5s) — WOB 10.8s-এর ভেতরে। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v489-family: nova race widened inside the 10.8s window', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('mmRacePool(u, 10, timeout, novaOk, headers)'), 'nova px race = 10');
  assert.ok(src.includes('Math.min(4500, ms || 3500)'), 'nova timeout up to 4.5s');
  assert.ok(/MMWOB \|\| 10800/.test(src), 'MM window stays 10800');
  assert.ok(src.includes('Promise.any([directP, pxP])'), 'hedge intact');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 489, 'version >= 489');
});
