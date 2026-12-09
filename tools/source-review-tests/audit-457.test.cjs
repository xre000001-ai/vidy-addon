/* v1.34.457 — proxy source re-ranking from the user's own scan (06-12-2026, n=20 per source):
   stormsia 4/20 · proxyscrape-v4(5s) 2/20 · thordata 2/20 · proxmint/monosans/pscrape(2s)/zloi 1/20
   · ZERO (0/20-0/5): vakhov, mmpx12, prxchk, roosterkid, zaeem20, aliilapro, litport, proxifly,
   thespeedx, clarketm + both HTML lists (ssl-proxy.html, free-proxy-list.net).
   Applied to ALL FOUR candidate feeds (enrichPool QLISTS/lists, SPOOL discovery,
   VY discovery, MM discovery): winners first / zeros removed; volume preserved via
   the measured-positive proxyscrape family (country variants) so refill starvation
   (451) cannot regress. stormsia added where missing. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');

const urlsIn = body => (body.match(/'https:\/\/[^']+'/g) || []).join('\n');

test('enrichPool QLISTS: winners ranked, zeros removed', () => {
  const a = src.indexOf('const QLISTS = [');
  const b = src.indexOf('];', src.indexOf('const lists = [')) + 2;
  assert.ok(a > 0 && b > a, 'QLISTS+lists located');
  const body = src.slice(a, b);
  const order = ['stormsia', 'timeout=5000', 'Thordata', 'proxmint', 'monosans', 'hideip', 'timeout=2000'];
  let prev = -1;
  for (const needle of order) {
    const i = body.indexOf(needle);
    assert.ok(i > prev, 'rank position of ' + needle + ' (got ' + i + ' after ' + prev + ')');
    prev = i;
  }
  for (const dead of ['ssl-proxy', 'free-proxy-list.net', 'Zaeem20', 'ALIILAPRO', 'litportnet',
                      'vakhov', 'mmpx12', 'prxchk', 'roosterkid']) {
    assert.ok(!body.includes(dead), 'zero-yield source still present: ' + dead);
  }
  assert.ok(src.includes('QT1 || 6'), 'QT1 tier split intact');
  assert.ok(src.includes('স্ক্যানের সদ্য-ফলাফল'), 'new measurement documented');
});

test('SPOOL discovery: winners in, zeros out', () => {
  const a = src.indexOf('const SPOOL_DISCOVERY_URLS');
  const b = src.indexOf('];', a) + 2;
  const urls = urlsIn(src.slice(a, b));
  for (const need of ['stormsia', 'Thordata', 'timeout=5000&country=us']) assert.ok(urls.includes(need), 'missing ' + need);
  for (const dead of ['prxchk', 'vakhov', 'roosterkid', 'mmpx12', 'proxifly']) assert.ok(!urls.includes(dead), 'zero still present: ' + dead);
});

test('VY discovery: zeros replaced by measured-family volume (refill base kept)', () => {
  const a = src.indexOf('const VY_DISCOVERY');
  const b = src.indexOf('setTimeout(() => {', a);
  const body = src.slice(a, b);
  const urls = urlsIn(body);
  for (const need of ['stormsia', 'Thordata', 'country=us', 'country=vn']) assert.ok(urls.includes(need), 'missing ' + need);
  for (const dead of ['Zaeem20', 'TheSpeedX', 'clarketm', 'vakhov', 'mmpx12', 'proxifly/free-proxy-list']) {
    assert.ok(!urls.includes(dead), 'zero still present: ' + dead);
  }
  assert.ok(body.includes('v1.34.457'), 'rationale comment present');
  assert.ok((urls.match(/https:/g) || []).length >= 9, 'candidate volume kept');
});

test('MM discovery: Zaeem20 swapped for thordata', () => {
  const a = src.indexOf('const MM_DISCOVERY');
  const b = src.indexOf('cap: 2000', a);
  const urls = urlsIn(src.slice(a, b));
  assert.ok(urls.includes('Thordata'), 'thordata in MM discovery');
  assert.ok(!urls.includes('Zaeem20'), 'Zaeem20 removed');
  assert.ok(urls.includes('stormsia'), 'stormsia kept');
});

test('invariants: admission gate, raw-push, geo-IP proxifly(BD) untouched', () => {
  assert.ok(src.includes('r2(ms < 2500 ? { px, ms } : null)'), 'admission ms<2500 intact');
  assert.ok(src.includes("PX_PROBE_URL = 'https://www.google.com/generate_204'"), 'probe URL intact');
  assert.ok(src.includes('pxRawPush(cands)'), 'raw push intact');
  assert.ok(src.includes('proxifly/free-proxy-list/main/proxies/countries/BD/data.json'), 'proxifly BD geo-IP dataset (different purpose) kept');
  assert.ok(src.includes('const QLISTS = ['), 'QLISTS marker kept (audit-456)');
});
