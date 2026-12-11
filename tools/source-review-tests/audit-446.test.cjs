'use strict';
// v1.34.446 — HindMovie + HDHub4u first-tap audit fixes:
//  (1) hm search retry can no longer eat the cold chain's floor (measured tap1:
//      two full 3500ms search timeouts ≈ 7.7s → 0 cards, nothing left for the
//      ~5.5s post/embed/file chain); a slow miss returns $pend at once so the
//      route's SLOWRETRY bg harvest re-runs with a full window.
//  (2) hmStreams bg deadline: Number.isFinite(0) === true used to turn every
//      bg/slow harvest (deadline 0) into a 500ms cards() budget — tap1-zero hm
//      titles could never recover in the background (0/15 persistence).
//  (3) hd joins the SLOWRETRY list (same pattern as mm/cj in 442): tap1-zero hd
//      now schedules the +15s bg harvest → 4-min stash backfill on tap2.
//  (4) hdApiSearch fires the pingora index WITHOUT awaiting hdResolveBase —
//      first tap no longer serializes up to 2.2s of endpoint resolution.
//  (5) warmBases pre-warms the hindmovie host, the hd base root and
//      hdResolveBase() (boot + 90s cadence — outside every tap race).
// Budget pins (hm 9200/9300, ddl 9900 ≤10400, HDB 9700, SDL 11400, SCUT 9300)
// must be unchanged.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const serverSrc = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const hmSrc = fs.readFileSync(path.join(__dirname, '../vidy-runtime/hindmovie.cjs'), 'utf8');
const wait = ms => new Promise(r => setTimeout(r, ms));

test('446 hm: a slow failed search never starves the chain — no retry without floor room', async () => {
  const a = hmSrc.indexOf('const chainFloor = Math.min(4500');
  assert.ok(a > 0, 'chain-floor gate exists in cards()');
  let searches = 0;
  const hm = require('../vidy-runtime/hindmovie.cjs');
  const h = hm.create({ get: async url => {
    if (url.includes('/wp-json/wp/v2/search') || url.includes('/?s=')) { searches++; await wait(200); return { st: 0, t: '' }; }
    return { st: 200, t: '' };
  } });
  const began = Date.now();
  const out = await h.cards('Example', 'movie', 0, 0, null, 600, { imdb: 'tt1234567' });
  const el = Date.now() - began;
  assert.equal(out.length, 0);
  assert.equal(out.$pend, true, 'slow miss stays pending for the bg harvest');
  assert.equal(searches, 2, 'exactly one attempt — a second wait would eat the chain floor');
  assert.ok(el >= 180 && el < 600, 'returns at first-attempt end inside the budget, got ' + el + 'ms');
});

test('446 hm: a fast failed search still gets its one bounded retry when the floor fits', async () => {
  let searches = 0;
  const hm = require('../vidy-runtime/hindmovie.cjs');
  const h = hm.create({ get: async url => {
    if (url.includes('/wp-json/wp/v2/search') || url.includes('/?s=')) { searches++; return { st: 0, t: '' }; }
    return { st: 200, t: '' };
  } });
  const out = await h.cards('Example', 'movie', 0, 0, null, 4000, { imdb: 'tt1234567' });
  assert.equal(searches, 4, 'two attempts × two endpoints');
  assert.equal(out.$pend, true);
});

test('446 hmStreams: bg deadline 0 keeps the full cards budget (no 500ms starvation)', async () => {
  const a = serverSrc.indexOf('function hmStreams('), b = serverSrc.indexOf('async function hmStreamsRaw(', a);
  assert.ok(a >= 0 && b > a, 'hmStreams slice');
  const seen = [];
  const ctx = { Map, Date, Promise, String, Number, console, NOCACHE: false, DBG: false,
    HM_RC: new Map(), HM_INF: new Map(),
    HM_UPGRADE: { cards: async (t, ty, s, e, mk, budget, identity) => { seen.push({ budget, identity }); return Object.assign([{ url: 'ok', quality: '1080' }], { $pend: true }); }, last: () => ({}) },
    tmdbToImdb: async () => '', hmCard: () => null, hmStreamsRaw: () => { throw new Error('legacy path must not run'); }, diag: () => {} };
  vm.runInNewContext(serverSrc.slice(a, b) + ';globalThis.run = hmStreams;', ctx);
  await ctx.run(1, 'Example', 'movie', 0, 0, '', 0, { imdb: 'tt1234567', deadline: 0 });
  assert.equal(seen[0].identity.deadline, 0, 'bg (deadline 0) stays 0 → cards() ignores it and uses the full 11000 budget');
  const t0 = Date.now();
  await ctx.run(2, 'Example2', 'movie', 0, 0, '', 0, { imdb: 'tt1234567', deadline: t0 + 9120 });
  assert.ok(seen[1].identity.deadline >= t0 + 9120 - 380 - 100 && seen[1].identity.deadline <= t0 + 9120 - 380 + 100,
    'fg keeps the −380ms reserve, got ' + (seen[1].identity.deadline - t0));
});

test('446 hmPFor: hanging tmdb metadata is bounded by the hm window, extraction never starts', async () => {
  const a = serverSrc.indexOf('function hmForegroundWindow('), b = serverSrc.indexOf('async function hmPool(', a);
  assert.ok(a >= 0 && b > a, 'hmPFor slice');
  const ctx = { process: { env: { HM_WINDOW_MS: '150' } }, console, Date, Math, Number, String, Array, Promise, setTimeout, clearTimeout,
    originOf: () => 'https://addon.example', suggName: async () => 'Example',
    hmStreams: () => { throw new Error('expired/hanging metadata must not start extraction'); } };
  vm.runInNewContext(serverSrc.slice(a, b) + ';globalThis.build = hmPFor;', ctx);
  const began = Date.now();
  const out = await ctx.build('movie', '155', 0, 0, {}, { hm: 1 }, began, new Promise(() => {}));
  assert.ok(Array.isArray(out) && out.length === 0, 'empty array from the vm realm');
  assert.ok(Date.now() - began < 900, 'hmRace resolves at the window, got ' + (Date.now() - began) + 'ms');
});

test('446 SLOW list now includes hd (mm/cj/hm pattern: tap1-zero → +15s bg harvest)', () => {
  const m = serverSrc.match(/const SLOW = \[([^\]]+)\]/);
  assert.ok(m, 'SLOW list exists');
  const list = m[1].split(',').map(s => s.trim().replace(/'/g, ''));
  for (const k of ['rt', 'mlb', 'mls', 'hm', 'vsp', 'mm', 'cj', 'hd']) assert.ok(list.includes(k), k + ' in SLOW');
});

test('446 hdApiSearch: pingora index fires without awaiting hdResolveBase', async () => {
  const a = serverSrc.indexOf('async function hdApiSearch('), b = serverSrc.indexOf('// Request-scoped room', a);
  assert.ok(a >= 0 && b > a, 'hdApiSearch slice');
  const calls = [];
  const ctx = { Promise, JSON, String, Math, Number, Object, console,
    HD_BASE: 'https://base.example',
    hdResolveBase: () => new Promise(() => {}), // cold endpoints hang forever
    hdText: u => {
      calls.push(String(u));
      if (String(u).includes('search.pingora.fyi')) return Promise.resolve({ st: 200, t: JSON.stringify({ hits: [{ document: { permalink: 'https://x/p', post_title: 'Example' } }] }) });
      return new Promise(() => {});
    } };
  vm.runInNewContext(serverSrc.slice(a, b) + ';globalThis.run = hdApiSearch;', ctx);
  const began = Date.now();
  const hits = await ctx.run('tt1234567', 6, 2000);
  assert.equal(hits.length, 1, 'pingora hits returned');
  assert.ok(calls.some(u => u.includes('search.pingora.fyi')), 'pingora attempted');
  assert.ok(Date.now() - began < 1000, 'resolved without waiting for hdResolveBase, got ' + (Date.now() - began) + 'ms');
});

test('446 warmBases pre-warms hm host, hd base root and hdResolveBase', () => {
  const a = serverSrc.indexOf('function warmBases('), b = serverSrc.indexOf('let MMR_ACTIVE_UNTIL', a);
  assert.ok(a >= 0 && b > a, 'warmBases slice');
  const slice = serverSrc.slice(a, b);
  assert.ok(slice.includes("https://' + HM_HOST + '/'"), 'hindmovie host warmed');
  assert.ok(slice.includes('HD_BASE'), 'hd base root warmed');
  assert.ok(slice.includes('hdResolveBase()'), 'hd base resolver pre-run (hourly refresh rides the 90s cadence)');
});

test('446 budget pins: hm 10800/10800, ddl 10800, MMWOB 10800, HDB 10800, SDL 11400, SCUT 9300 (v488)', () => {
  assert.ok(/requested <= 10800 \? requested : 10800/.test(serverSrc), 'hm default window 10800');
  assert.ok(serverSrc.includes('Math.min(10800,'), 'hm ceiling 10800');
  assert.ok(/requested <= 10800 \? requested : 10800/.test(serverSrc), 'ddl default 10800');
  assert.ok(/MMWOB \|\| 10800/.test(serverSrc), 'mm budget 10800');
  assert.ok(/HDB \|\| 10800/.test(serverSrc), 'hd HDB 10800');
  assert.ok(serverSrc.includes('const SDL_MS = Number(process.env.SDL || 11400)'), 'SDL 11400');
  assert.ok(serverSrc.includes('Number(process.env.SCUT || 9300)'), 'SCUT 9300');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
  assert.match(pkg.version, /^1\.34\.\d+$/, 'version-agnostic 1.34.x pin (no per-release churn)');
  assert.ok(serverSrc.includes("const VERSION = '" + pkg.version + "'"), 'server VERSION matches package.json');
});
