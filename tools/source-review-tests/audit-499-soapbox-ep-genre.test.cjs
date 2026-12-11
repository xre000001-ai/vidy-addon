/* v1.34.499-family — Soapbox EP-নম্বরিং (0-বেসড-order) + ক্যাটাগরি-কীওয়ার্ড-ইউনিয়ন + skip-সেম্যান্টিক্স। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v499-family: positional ep numbers + genre keyword union + skip item-offset', () => {
  const mod = fs.readFileSync(path.join(root, 'tools/vidy-runtime/trimz.cjs'), 'utf8');
  assert.ok(mod.includes('order ০-বেসড'), '0-based order note');
  assert.ok(mod.includes('e.n = i + 1'), 'positional 1..N episode numbers');
  assert.ok(!mod.includes('n: Number(v.order || i + 1)'), 'old falsy-0 numbering removed');
  assert.ok(mod.includes('async function genreBrowse'), 'genre keyword union');
  assert.ok(mod.includes("k: ['zombie', 'apocalypse', 'undead']"), 'zombie keywords');
  assert.ok(mod.includes('k: [\'romance\', \'love\', \'heart\']') || mod.includes("k: ['romance', 'love', 'heart']"), 'romance keywords');
  assert.ok(mod.includes('gb.slice(st, st + 60)'), 'genre item-offset paging');
  assert.ok(mod.includes('await latestPage(S, 30, ms)'), 'browse item-offset paging');
  assert.ok(mod.includes('genreBrowse, GENRES'), 'export');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 499, 'version >= 499');
});
