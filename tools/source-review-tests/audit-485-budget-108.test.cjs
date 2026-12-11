/* v1.34.485-family — বাজেট 10.8s: CJ 10800 (bound 11000) • HM 10800 (SDL-550, v488) • DDL 10800 (v488)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v485/488-family: CJ 10800, HM 10800, DDL 10800 within fg cut', () => {
  const cj = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy.cjs'), 'utf8');
  assert.ok(cj.includes('configured <= 11000 ? configured : 10800'), 'CJ budget 10800');
  assert.ok(!cj.includes('? configured : 9800'), 'old CJ 9800 gone');
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('Math.min(10800, (Number.isFinite(outer) ? outer : 12000) - 550)'), 'HM cap 10800 SDL-550');
  assert.ok(src.includes('requested <= 10800 ? requested : 10800'), 'HM default 10800');
  assert.ok(src.includes('Math.min(10800, (Number.isFinite(outer) ? outer : 11400) - 550)'), 'DDL cap 10800 SDL-550');
  assert.ok(src.includes('requested <= 10800 ? requested : 10800'), 'DDL default 10800');
  assert.ok(/HDB \|\| 10800/.test(src), 'hd HDB 10800');
  assert.ok(!src.includes('? requested : 9200') && !src.includes('? requested : 9900'), 'old hm/ddl defaults gone');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 485, 'version >= 485');
});
