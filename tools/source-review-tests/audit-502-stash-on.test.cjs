/* v1.34.502-family — stash ডিফল্ট-চালু + প্রতি-সোর্স-ইউনিয়ন (monotonic) + মেমরি-ক্যাপ। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v502-family: source stash default-on with union merge and bounded memory', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes("process.env.SRCSTASH !== '0'"), 'stash default-on (opt-out)');
  assert.ok(src.includes('SSTASHC || 36'), 'per-source card cap 36');
  assert.ok(src.includes('SSTASHN || 240'), 'route cap 240');
  assert.ok(src.includes('_sc.cards.length > outs[_i].length'), 'union when stash richer');
  assert.ok(src.includes("_hv = new Set(outs[_i].map(c2 => String(c2.url || '').split('?')[0]))"), 'url dedup on union');
  assert.ok(src.includes('_sc0.cards.length > snapOuts[_i0].length'), 'snapshot union too');
  assert.ok(src.includes("cards: cards.slice(0,"), 'stashPut slices');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 502, 'version >= 502');
});
