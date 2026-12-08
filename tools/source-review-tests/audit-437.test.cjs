'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { namedFunction } = require('./extract.cjs');

const root = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('437 version sync and cold-boot trainer/prewarm scheduling invariants', () => {
  assert.match(pkgJson.version, /^1\.34\.\d+$/);
  assert.ok(Number(pkgJson.version.split('.')[2]) >= 437);
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
  assert.match(serverSrc, /process\.uptime\(\) < Number\(process\.env\.SPBOOT \|\| 3\)/);
  assert.match(serverSrc, /Number\(process\.env\.SPBOOT_DELAY \|\| 3500\)/);
  assert.match(serverSrc, /Number\(process\.env\.PXBOOT_DELAY \|\| 5000\)/);
  assert.match(serverSrc, /Number\(process\.env\.KICKSUB_MS \|\| 5500\)/);
  assert.match(serverSrc, /Number\(process\.env\.DTPRE_MS \|\| 12000\)/);
});

test('437 proxiedGet aborts open TCP sockets immediately on cancelTok and racePool/pxsGet/mmRacePool skip false penalties on aborted siblings', async () => {
  let openServerSockets = 0;
  let markConnected, markClosed;
  const connectedP = new Promise(r => { markConnected = r; });
  const closedP = new Promise(r => { markClosed = r; });
  const serverSocks = new Set();
  const hangProxy = net.createServer(sock => {
    serverSocks.add(sock);
    openServerSockets++;
    markConnected();
    sock.resume();
    sock.on('close', () => { serverSocks.delete(sock); openServerSockets--; markClosed(); });
    sock.on('error', () => {});
  });
  await new Promise(r => hangProxy.listen(0, '127.0.0.1', r));
  const port = hangProxy.address().port;

  try {
    const ctxPx = {
      Promise, URL, Buffer, Object, Number, Math, Error, String, Date, parseInt,
      process: { env: {} }, APIH: 'api.wecollege.net',
      setTimeout, clearTimeout,
      net, tls: require('node:tls'),
      UA: 'vidy-test', VIDY_REFERER: 'https://www.vidy.st/',
      SHARED_TLS_CTX: {},
      tlsSessGet: () => null, tlsSessPut: () => {}, tlsSessDrop: () => {},
      dechunk: b => b,
    };
    vm.createContext(ctxPx);
    vm.runInContext(namedFunction(serverSrc, 'proxiedGet'), ctxPx);

    const tok = {
      aborted: false, _f: [],
      onAbort(fn) { if (this.aborted) { fn(); return null; } this._f.push(fn); return () => {}; },
      abort() { if (this.aborted) return; this.aborted = true; for (const fn of this._f.splice(0)) fn(); }
    };
    const p = ctxPx.proxiedGet(`127.0.0.1:${port}`, 'https://example.com/slow', 5000, undefined, undefined, undefined, tok);
    await connectedP;
    assert.equal(openServerSockets, 1, 'proxy TCP socket should be open in flight');
    tok.abort();
    await assert.rejects(() => p, err => err && err.aborted === true);
    await closedP;
    assert.equal(openServerSockets, 0, 'aborted proxy socket must close immediately');
  } finally {
    for (const s of serverSocks) { try { s.destroy(); } catch (_) {} }
    await new Promise(r => hangProxy.close(r));
  }

  // Verify racePool cancels slower sibling and never records false failure on it
  const spoolFalse = [], pxFalse = [];
  const slowTimers = [];
  const ctxRace = {
    Date, Promise, Map, Set, Math, Error, setTimeout, clearTimeout,
    POOL: [{ px: 'slow-live', ms: 400 }, { px: 'fast-live', ms: 300 }],
    PX_RUN: new Map(),
    PX_SITE: new Set(['slow-live', 'fast-live']),
    pxScore: (_px, ms) => ms,
    spoolPick: () => ['slow-live', 'fast-live'],
    mmResolveEmpty: () => false,
    spoolRec: (_k, px, ok) => { if (!ok) spoolFalse.push(px); },
    pxRec: (px, ok) => { if (!ok) pxFalse.push(px); },
    proxiedGet: (px, _u, _t, _h, _tag, _wb, cancelTok) => new Promise((resolve, reject) => {
      if (px === 'fast-live') { setTimeout(() => resolve('valid-body'), 10); return; }
      let slowT = null;
      const off = cancelTok && cancelTok.onAbort(() => { if (slowT) clearTimeout(slowT); reject(Object.assign(new Error('proxy-aborted'), { aborted: true })); });
      slowT = setTimeout(() => { if (off) off(); resolve('valid-body-late'); }, 600);
      slowTimers.push(slowT);
    }),
  };
  vm.createContext(ctxRace);
  vm.runInContext(namedFunction(serverSrc, 'racePool'), ctxRace);
  const won = await ctxRace.racePool('https://site.example/page', 2, 2000, 'az', b => b.startsWith('valid'));
  assert.equal(won.px, 'fast-live');
  await new Promise(r => setTimeout(r, 30));
  for (const t of slowTimers) clearTimeout(t);
  assert.deepEqual(spoolFalse, [], 'aborted sibling in racePool must not be penalized in SPOOL');
  assert.deepEqual(pxFalse, [], 'aborted sibling in racePool must not be penalized in PX_RUN');
});

test('437 spoolPick prioritizes runtime-verified proxies over stale disk seeds and spoolRec quarantines failing disk seeds on first strike', () => {
  const pool = new Map();
  const now = Date.now();
  for (let i = 0; i < 120; i++) {
    pool.set('seed-' + i, { ms: 300 + i, ok: 1, fail: 0, ts: now, ban: 0, seeded: true });
  }
  pool.set('live-1', { ms: 1400, ok: 1, fail: 0, ts: now, ban: 0, seeded: false });
  pool.set('live-2', { ms: 1600, ok: 1, fail: 0, ts: now, ban: 0, seeded: false });

  const ctx = {
    Date, Map, Set, Math, Number, String, Array,
    POOL: [], PX_SITE: new Set(), SPOOL_TRIED: new Map(),
    srcPool: () => pool,
    spoolFresh: e => !!e && (e.ok || 0) > 0 && !(e.ban > Date.now()),
    pxScore: (_p, ms) => ms,
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'spoolPick') + '\n' + namedFunction(serverSrc, 'spoolRec'), ctx);

  const picked2 = Array.from(ctx.spoolPick('m4u', 2));
  assert.deepEqual(picked2, ['live-1', 'live-2'], 'runtime-verified proxies must not be buried under 120 unverified disk seeds');

  // Failing disk seed is quarantined on strike 1; runtime-verified node gets 2 strikes
  ctx.spoolRec('m4u', 'seed-0', false, 0);
  assert.ok(pool.get('seed-0').ban > Date.now(), 'dead unverified disk seed must quarantine on 1st failure');

  ctx.spoolRec('m4u', 'live-1', false, 0);
  assert.equal(pool.get('live-1').ban, 0, 'runtime-verified proxy tolerates 1 transient failure');
  ctx.spoolRec('m4u', 'live-1', false, 0);
  assert.ok(pool.get('live-1').ban > Date.now(), 'runtime-verified proxy quarantines on 2nd consecutive failure');
});

test('437 twrFetch skips rtDubMap for render-ready cards (zero 6.4s rareanimes.mov stall on tap-1)', async () => {
  let dubCalls = 0;
  const ctx = {
    Date, URLSearchParams, JSON, String, Number, Math, Array, Object, Promise, Error,
    process: { env: {} },
    DBG: false,
    TWR_INFLIGHT: { n: 0 },
    rtJGet: () => '',
    rtJPut: () => {},
    showCore: s => s,
    twTitleOk: () => true,
    rtMqExpand: x => x,
    rtMqFid: () => '',
    rtNormDub: s => s,
    rtDubMap: async () => {
      dubCalls++;
      await new Promise(r => setTimeout(r, 500));
      return {};
    },
    directGet: async () => JSON.stringify({
      catalog: { show: 'doraemon', live: 'doraemon-hindi' },
      results: [{
        card: 1,
        quality: '1080p',
        lang: 'Hindi',
        title: '⧉ Doraemon\n⧠ S1E1\n⊞ RareToons ⌗ Hindi',
        url: 'https://cdn.example/doraemon-s1e1.mkv',
        filename: 'Doraemon.S01E01.1080p.mkv',
      }],
    }),
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'twrFetch'), ctx);

  const t0 = Date.now();
  const cards = await ctx.twrFetch('https://rt.example', 'raretoons', 'Doraemon', 'series', 1, 1, t0, 3000);
  assert.equal(cards.length, 1);
  assert.equal(dubCalls, 0, 'render-ready RareToons cards must never wait on rtDubMap');
  assert.ok(Date.now() - t0 < 450);
});

test('437 ottGet short-circuits real h404 without proxy retries and hedges ott SPOOL when direct stalls', async () => {
  let poolCalls = 0;
  let mode = '404';
  const stallTimers = [];
  const ctx = {
    Date, Promise, Set, Map, Math, Number, String, JSON, Error,
    setTimeout, clearTimeout,
    DBG: false, NOCACHE: true,
    OTT_MEMO: new Map(),
    OTT_HOSTS: ['https://api3.devcorp.me', 'https://api2.devcorp.me'],
    OTT_API: 'https://api3.devcorp.me',
    OTT_DIR_COOL_UNTIL: 0,
    ottDec: () => null,
    vspPick: () => null,
    vspMark: () => {},
    vspText: async () => {
      if (mode === '404') throw new Error('h404');
      await new Promise(r => { stallTimers.push(setTimeout(r, 4000)); });
      throw new Error('timeout');
    },
    racePool: async () => {
      poolCalls++;
      return { body: JSON.stringify({ result: [{ id: 1, title: 'Squid Game', year: 2021, type: 'drama' }] }), px: '1.2.3.4:8080' };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'ottGet'), ctx);

  try {
    const miss = await ctx.ottGet('https://api3.devcorp.me/vod/999/detail', 'd:999', 60000);
    assert.equal(miss, null);
    assert.equal(poolCalls, 0, 'h404 from OTT_HOSTS must not waste proxy calls');

    mode = 'stall';
    const t0 = Date.now();
    const hit = await ctx.ottGet('https://api3.devcorp.me/vod/search?page=1&keyword=squid', 's:squid', 60000);
    const el = Date.now() - t0;
    assert.ok(hit && Array.isArray(hit.result) && hit.result.length === 1);
    assert.equal(poolCalls, 1, 'stalled direct must hedge via ott SPOOL');
    assert.ok(el < 2200, 'ottGet hedge must resolve around ~650ms without waiting 4000ms direct timeout');
  } finally {
    for (const t of stallTimers) clearTimeout(t);
  }
});

test('437 findTmdbInfo and nameForTmdb cross-seed series/tv names, years, and external_ids to eliminate duplicate TMDB waterfalls', async () => {
  let tmdbCalls = [];
  const memo = new Map();
  const ctx = {
    Promise, Map, Set, Object, Number, Date, Math, String, Array, JSON, Error,
    encodeURIComponent, parseInt, setTimeout, clearTimeout,
    CINEMETA: 'https://v3-cinemeta.strem.io',
    TMDBP: 'https://tmdb-mirror.example',
    memo,
    pending: new Map(),
    SKY_YEARS: new Map(),
    YEAR_CACHE: new Map(),
    OL_CACHE: new Map(),
    _shrink: m => m.clear(),
    memoGet(k, ttl) { const h = memo.get(k); return h && (Date.now() - h.ts) < ttl ? h.v : null; },
    memoSet(k, v) { memo.set(k, { ts: Date.now(), v }); },
    pooledGet: async url => {
      if (url.includes('cinemeta')) return JSON.stringify({ meta: { name: 'Severance', releaseInfo: '2022' } });
      throw new Error('no-pool');
    },
    tmdbGet: async ep => {
      tmdbCalls.push(ep);
      if (ep.startsWith('/find/')) throw new Error('direct-find-slow');
      if (ep.startsWith('/tv/95396')) {
        return JSON.stringify({ id: 95396, name: 'Severance', first_air_date: '2022-02-17', external_ids: { imdb_id: 'tt11280740' } });
      }
      throw new Error('unexpected:' + ep);
    },
    tmdbSearchPick: async () => ({ id: 95396, name: 'Severance', year: 2022 }),
  };
  vm.createContext(ctx);
  vm.runInContext(
    [
      namedFunction(serverSrc, 'dedupe'),
      namedFunction(serverSrc, 'findTmdbInfo'),
      namedFunction(serverSrc, 'nameForTmdb'),
      namedFunction(serverSrc, 'skyYear'),
      namedFunction(serverSrc, 'yearForTmdb'),
    ].join('\n'),
    ctx
  );

  // cinemetaFlow winner seeds nm:series, nm:tv, t2i:series, t2i:tv, YEAR_CACHE, and SKY_YEARS
  const info = await ctx.findTmdbInfo('tt11280740', 'series');
  assert.equal(info.id, 95396);
  tmdbCalls = [];
  assert.equal(await ctx.nameForTmdb(95396, 'tv'), 'Severance');
  assert.equal(await ctx.nameForTmdb(95396, 'series'), 'Severance');
  assert.equal(await ctx.yearForTmdb(95396, 'tv'), 2022);
  assert.equal(await ctx.skyYear(95396, true), 2022);
  assert.equal(ctx.memoGet('t2i:tv:95396', 86400000), 'tt11280740');
  assert.deepEqual(tmdbCalls, [], 'downstream tv/series name & year lookups must hit seeded caches with zero extra TMDB calls');

  // Fresh TMDB series tap shares one flight between 'series' and 'tv' and seeds external_ids
  memo.clear(); ctx.YEAR_CACHE.clear(); ctx.SKY_YEARS.clear();
  const [nSeries, nTv] = await Promise.all([ctx.nameForTmdb(95396, 'series'), ctx.nameForTmdb(95396, 'tv')]);
  assert.equal(nSeries, 'Severance');
  assert.equal(nTv, 'Severance');
  assert.equal(tmdbCalls.length, 1, 'concurrent series + tv nameForTmdb calls must share one TMDB request');
  assert.equal(ctx.memoGet('t2i:tv:95396', 86400000), 'tt11280740');
});

test('437 vspPick prefers live verified POOL nodes over stale VSP_POOL entries and vspMark prunes dead nodes', () => {
  const vspPool = Array.from({ length: 80 }, (_, i) => ({ px: `10.0.0.${i + 1}:8080`, ms: 300 + i }));
  const now = Date.now();
  const ctx = {
    Date, Map, Set, Math, Number, String, Array,
    VSP_POOL: vspPool,
    VSP_CAP: 1155,
    VSP_BAD: new Map(),
    VSP_FAIL: new Map(),
    POOL: [{ px: '99.88.77.66:3128', ms: 900 }],
    PX_SITE: new Set(['99.88.77.66:3128']),
    PX_LASTOK: new Map([['99.88.77.66:3128', now]]),
  };
  vm.createContext(ctx);
  vm.runInContext(
    [
      namedFunction(serverSrc, 'vspSubnet'),
      namedFunction(serverSrc, 'vspMark'),
      namedFunction(serverSrc, 'vspPick'),
    ].join('\n'),
    ctx
  );

  // Live PX_SITE node ranks ahead of unverified static VSP_POOL nodes
  const first = ctx.vspPick(null, new Set());
  assert.equal(first.px, '99.88.77.66:3128');

  // Dead static VSP_POOL node is evicted after 2 consecutive failures
  const beforeLen = vspPool.length;
  ctx.vspMark('10.0.0.1:8080', false, 0);
  ctx.vspMark('10.0.0.1:8080', false, 0);
  assert.equal(vspPool.length, beforeLen - 1);
  assert.equal(vspPool.some(c => c.px === '10.0.0.1:8080'), false);
});

