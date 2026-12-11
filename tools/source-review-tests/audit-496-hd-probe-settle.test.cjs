/* v1.34.496-family — hd probe settle-cap 3.4s (HDPROBEMS) — ফার্স্ট-ট্যাপ-শূন্য-কমানো; deadline নিরাপদ। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v496-family: hd probe budget tunable with 3.4s default, deadline-bounded', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('HDPROBEMS || 3400'), 'probe settle-cap default 3.4s');
  assert.ok(!src.includes('Math.min(2800, deadline - Date.now())'), 'old 2.8s cap replaced in probe');
  assert.ok(/Math\.min\(deadline, Date\.now\(\) \+ Number\(process\.env\.HDPROBEMS \|\| 3400\)\)/.test(src), 'pump cap deadline-bounded');
  assert.ok(/HDB \|\| 10800/.test(src), 'hd budget untouched');
  assert.ok(src.includes('$pend'), 'partial-emit preserved');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 496, 'version >= 496');
});
