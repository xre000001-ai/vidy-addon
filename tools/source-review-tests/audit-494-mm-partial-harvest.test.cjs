/* v1.34.494-family — MM আংশিক-সংগ্রহ (৯.২সে) — বাহির-কাটে-কাটা-বন্ধ; দ্রুত-ট্যাপে অপরিবর্তিত। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v494-family: mm harvest races a partial-snapshot safety guard (10.1s since v501)', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('MMPARTIALMS || 10100'), 'partial guard 10.1s (v501: full harvest preserved to 10.8s; 9.2s truncated slow providers)');
  assert.ok(src.includes('partial-harvest @'), 'partial marker');
  assert.ok(src.includes('mmHarvestProviders(_mmPs, 1)'), 'partial snapshot over the same promises');
  assert.ok(/MMWOB \|\| 10800/.test(src), 'MM window unchanged');
  assert.ok(src.includes('const _mmPs = [hubP, indexP, indexExpandP, vbP, orionP, novaP]'), 'same provider set without VidRift');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 494, 'version >= 494');
});
