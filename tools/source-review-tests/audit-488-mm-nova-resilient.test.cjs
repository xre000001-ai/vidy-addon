/* v1.34.488-family — nova px-হেজ + HM/DDL/HDB 10.8s। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v488-family: nova runs direct+px-pool hedge like mmResolveText; px-verified segments', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const novaAt = src.indexOf('async function mmNova');
  const novaEnd = src.indexOf('const MMHUB_LIB', novaAt);
  const nova = src.slice(novaAt, novaEnd > 0 ? novaEnd : novaAt + 6000);
  assert.ok(nova.includes('Promise.any([directP, pxP])'), 'direct + px hedge race');
  assert.ok(nova.includes('mmRacePool(u, 10, timeout, novaOk, headers)'), 'px race over the MM pool with nova headers (v489: 10px)');
  assert.ok(nova.includes('MM_NOVA_PX_LAST = Date.now()'), 'px success remembered');
  assert.ok(nova.includes("Date.now() - (MM_NOVA_PX_LAST || 0) > 120000"), 'blackout only when px is dead too');
  assert.ok(nova.includes('b[0] !== 0x3c'), 'px segment-verify rejects HTML bodies');
  assert.ok(nova.includes("Range: 'bytes=0-1023'"), 'bounded range via px');
  assert.ok(nova.includes("z.hostname === 'scraper.vidbolt.xyz'"), 'trusted-host filter intact');
  assert.ok(nova.includes('/^(720|1080|2160)p$/i'), 'declared-HD filter intact');
  assert.ok(src.includes('MM_NOVA_CF_UNTIL = Date.now() + 90000'), '90s blackout kept');
  assert.ok(src.includes("if (/\\/scrape\\/Nova\\//i.test(url))"), 'mmValidBody nova-JSON branch');
  assert.ok(src.includes('function mmRacePool(url, n, timeoutMs, accept, extraHdrs)'), 'mmRacePool extraHdrs');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 488, 'version >= 488');
});
test('v488-family: HM, DDL and HDB budgets at 10.8s (user ask)', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('Math.min(10800, (Number.isFinite(outer) ? outer : 12000) - 550)'), 'HM window 10800 (SDL-550)');
  assert.ok(src.includes('requested <= 10800 ? requested : 10800'), 'HM+DDL default 10800');
  assert.ok(src.includes('Math.min(10800, (Number.isFinite(outer) ? outer : 11400) - 550)'), 'DDL window 10800');
  assert.ok(src.includes('HDB || 10800'), 'hd budget 10800');
  assert.ok(!src.includes('HDB || 9700') && !src.includes('? requested : 10250') && !src.includes('Math.min(10000, (Number.isFinite(outer)'), 'old 9.7/10.25s windows gone');
});
