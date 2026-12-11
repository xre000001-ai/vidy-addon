/* v1.34.501-family — MM পূর্ণ-হারভেস্ট-সংরক্ষণ (10.1s আংশিক-গার্ড) + Soapbox কভার=মূল-পোস্টার। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v501-family: mm partial guard at 10.1s (no truncation of slow providers) + soapbox main-poster covers', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const mod = fs.readFileSync(path.join(root, 'tools/vidy-runtime/trimz.cjs'), 'utf8');
  assert.ok(src.includes('MMPARTIALMS || 10100'), 'partial guard moved to 10.1s');
  assert.ok(!src.includes('MMPARTIALMS || 9200'), 'old 9.2s truncation removed');
  assert.ok(/MMWOB \|\| 10800/.test(src), 'MM budget unchanged');
  assert.ok(mod.includes('function posterFor'), 'feed-cache poster lookup');
  assert.ok(mod.includes('background: _mainPoster || undefined'), 'meta background = main poster');
  assert.ok(mod.includes('background: x.poster || undefined'), 'catalog cover = main poster');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 501, 'version >= 501');
});
