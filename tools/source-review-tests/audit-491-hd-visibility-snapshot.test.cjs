/* v1.34.491-family — hd দৃশ্যমানতা + সর্ব-হোস্ট hd-হেজ + উষ্ণ-স্টেট স্ন্যাপশট-এক্সপোর্ট। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v491-family: hd counters, all-host hedge with CF validation, pingora JSON accepted', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('const HD_ST = { search: 0, searchHit: 0, cf: 0, cards: 0 }'), 'hd counter block');
  assert.ok(src.includes('hd: HD_ST'), 'hd counters exposed in /_health');
  assert.ok(src.includes("if (/just a moment|attention required|cf-error|access denied/i.test(String(r.t || '').slice(0, 4000))) HD_ST.cf++"), 'CF-detect counted');
  assert.ok(src.includes('return process.env.HDPX !== \'0\';'), 'hedge widened to all hosts');
  assert.ok(src.includes("if (/(?:^|\\.)pingora\\.fyi$/i.test(_hst)) return /^\\s*\\{/.test(t) && t.length > 40;"), 'pingora JSON validation');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 491, 'version >= 491');
});
test('v491-family: warm-state snapshot export restored (deploy-preceding bake contract)', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes("decodeURIComponent(_mk) !== String(process.env.POOLSNAPKEY || 'vidy-snap-464')"), 'key-gated export');
  assert.ok(src.includes("'vidy_proxy_pool.json', 'vidy_mm_pool.json', 'vidy_px_verified.json'"), 'state-file allowlist');
  assert.ok(src.includes('cinejoy-data/cinejoy_pk_pool.json'), 'cinejoy pool exportable');
  const snap = fs.readFileSync(path.join(root, 'vidy_pool_snapshot.py'), 'utf8');
  assert.ok(snap.includes('/_pool?key=') && snap.includes('files'), 'pull tool matches the contract');
});
