/* v1.34.490-family — প্রক্সি-পুল deploy-স্থায়িত্ব (ইউজার: প্রক্সি রিডিপ্লয়ে রিসেট নয়)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v490-family: warm generic px pool is baked into the deploy tree', () => {
  const raw = fs.readFileSync(path.join(root, 'vidy_proxy_pool.json'), 'utf8');
  const rows = JSON.parse(raw);
  assert.ok(Array.isArray(rows) && rows.length >= 60, 'pool file present with >=60 px (got ' + (Array.isArray(rows) ? rows.length : typeof rows) + ')');
  assert.ok(rows.every(p => p && typeof p.px === 'string' && p.px.includes(':')), 'entries are px:port shape');
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes("vidy_proxy_pool.json"), 'boot reads the baked pool');
  const cj = fs.existsSync(path.join(root, 'cinejoy-data', 'cinejoy_pk_pool.json'));
  assert.ok(cj, 'cinejoy pool state baked too');
});
