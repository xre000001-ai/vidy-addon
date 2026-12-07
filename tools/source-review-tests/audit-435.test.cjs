'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { AsyncLocalStorage } = require('node:async_hooks');
const { namedFunction } = require('./extract.cjs');

const root = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const nethexSrc = fs.readFileSync(path.join(root, 'nethex', 'server.js'), 'utf8');

test('435 directGet enforces wall-clock timeout, rejects truncated/aborted bodies, and dedupe recovers from stale inflight entries', async () => {
  const srv = http.createServer((req, res) => {
    if (req.url === '/trickle') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"streams":[');
      // Never ends, trickle keeps idle socket timer alive — tests wall-clock hardTo
      const iv = setInterval(() => { try { res.write(' '); } catch (_) {} }, 40);
      req.on('close', () => clearInterval(iv));
      return;
    }
    if (req.url === '/truncate') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '200' });
      res.write('{"streams":[{"url":"http://x');
      setTimeout(() => req.socket.destroy(), 15);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":1}');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  try {
    const ctx = {
      Promise, URL, Buffer, Object, Number, Math, Error, String, Date,
      setTimeout, clearTimeout,
      http, https: require('node:https'),
      UA: 'vidy-test', VIDY_REFERER: 'https://www.vidy.st/',
      HAGENT: new http.Agent({ keepAlive: false }),
      SAGENT: {}, SAGENTP: {},
      pending: new Map(),
    };
    vm.createContext(ctx);
    vm.runInContext(namedFunction(serverSrc, 'dedupe') + '\n' + namedFunction(serverSrc, 'directGet'), ctx);

    const t0 = Date.now();
    await assert.rejects(() => ctx.directGet(`http://127.0.0.1:${port}/trickle`, 220), /timeout/);
    assert.ok(Date.now() - t0 < 1000, 'wall-clock timeout must cut trickle stream promptly');

    await assert.rejects(() => ctx.directGet(`http://127.0.0.1:${port}/truncate`, 1000), /aborted|incomplete-body|ECONNRESET|socket hang up/i);

    const okBody = await ctx.directGet(`http://127.0.0.1:${port}/ok`, 1000);
    assert.equal(okBody, '{"ok":1}');

    // Synchronous throw inside dedupe fn does not wedge pending or throw synchronously outside Promise
    await assert.rejects(() => ctx.dedupe('k1', () => { throw new Error('sync-boom'); }), /sync-boom/);
    assert.equal(ctx.pending.has('k1'), false);

    // Aged-out (>25s) wedged inflight entry is bypassed cleanly and cannot let old .finally delete the replacement
    let oldResolve;
    const wedged = new Promise(r => { oldResolve = r; });
    wedged.__ts = Date.now() - 30000;
    ctx.pending.set('k2', wedged);
    let freshResolve;
    const fresh = ctx.dedupe('k2', () => new Promise(r => { freshResolve = r; }));
    assert.notEqual(fresh, wedged, 'stale >25s pending entry must be replaced');
    oldResolve('old');
    await new Promise(r => setImmediate(r));
    assert.equal(ctx.pending.get('k2'), fresh, 'old promise settling must not delete newer pending entry');
    freshResolve('fresh-ok');
    assert.equal(await fresh, 'fresh-ok');
    assert.equal(ctx.pending.has('k2'), false);
  } finally {
    await new Promise(r => srv.close(r));
  }
});

test('435 proxiedGet fails fast on immediate TCP FIN instead of waiting full proxy-timeout', async () => {
  const finProxy = net.createServer(sock => {
    sock.once('data', () => sock.end()); // Closes with FIN without sending HTTP 200
  });
  await new Promise(r => finProxy.listen(0, '127.0.0.1', r));
  const port = finProxy.address().port;

  try {
    const ctx = {
      Promise, URL, Buffer, Object, Number, Math, Error, String, Date, parseInt,
      process: { env: {} }, APIH: 'api.wecollege.net',
      setTimeout, clearTimeout,
      net, tls: require('node:tls'),
      UA: 'vidy-test', VIDY_REFERER: 'https://www.vidy.st/',
      SHARED_TLS_CTX: {},
      tlsSessGet: () => null, tlsSessPut: () => {}, tlsSessDrop: () => {},
      dechunk: b => b,
    };
    vm.createContext(ctx);
    vm.runInContext(namedFunction(serverSrc, 'proxiedGet'), ctx);

    const t0 = Date.now();
    await assert.rejects(
      () => ctx.proxiedGet(`127.0.0.1:${port}`, 'https://example.com/test', 4000),
      /proxy-closed|ECONNRESET/
    );
    assert.ok(Date.now() - t0 < 500, 'TCP FIN from dead proxy must fail immediately instead of 4000ms proxy-timeout');
  } finally {
    await new Promise(r => finProxy.close(r));
  }
});

test('435 withDeadline + withSources rescues already-harvested stream cards when a slow source hits outer deadline', async () => {
  const FG_CONTEXT = new AsyncLocalStorage();
  const a = serverSrc.indexOf('async function withSources(');
  const b = serverSrc.indexOf('// ---------- sources ----------', a);
  assert.ok(a > 0 && b > a);

  const ctx = {
    console,
    process: { env: {} },
    Promise, Map, Set, Object, Number, Date, Math, String, Array, Symbol,
    setTimeout, clearTimeout, setInterval, clearInterval,
    DBG: false,
    SDL_MS: 200,
    NXDEADLINE: 22000,
    VRC_TTL: 0,
    FG_CONTEXT,
    SRC_CAP_DEF: { mm: 12000, mls: 12000 },
    SRC_STATS: new Map(),
    srcCapFor: (_k, base) => base,
    srcStatRec: () => {},
    diag: () => {},
    stashPut: () => {},
    stashGet: () => null,
    LR: { sr: [] },
    PART_WHY: { nulls: 0, err: 0, timed: 0, stash: 0, pend: 0, rtw: 0 },
    qToList: () => [],
    qPass: () => true,
    nxLangPass: () => true,
    rtLangPass: () => true,
  };
  vm.createContext(ctx);
  const wdStart = serverSrc.indexOf('const DL_NONE = Symbol(');
  const wdEnd = serverSrc.indexOf('function kickSubs(', wdStart);
  assert.ok(wdStart > 0 && wdEnd > wdStart);
  vm.runInContext(serverSrc.slice(wdStart, wdEnd) + '\n' + serverSrc.slice(a, b) + '\nglobalThis.WS_SNAP = WS_SNAP;', ctx);

  let releaseSlow;
  const slowSource = new Promise(r => { releaseSlow = r; });
  const fastSource = new Promise(r => setTimeout(() => r([{ name: '▥ 1080 ▥', url: 'https://cdn.example/fast.m3u8', quality: '1080', bingeGroup: 'mm|test' }]), 20));
  const vidyFast = Promise.resolve([{ name: '▥ 1080 ▥', url: 'https://cdn.example/vidy.m3u8', quality: '1080', bingeGroup: 'vy|test' }]);

  const rescued = await FG_CONTEXT.run({ active: true }, () =>
    ctx.withDeadline(
      ctx.withSources(vidyFast, [{ key: 'mm', p: fastSource }, { key: 'mls', p: slowSource }], {}, Date.now(), '/stream/movie/tt1375666.json', null),
      90,
      '/stream/movie/tt1375666.json',
      30
    )
  );

  assert.ok(Array.isArray(rescued), 'withDeadline must rescue settled partial cards instead of returning null');
  assert.equal(rescued.length, 2, 'both Vidy and fast source cards must survive outer deadline');
  assert.equal(rescued.$partial, true, 'rescued stream list must be marked $partial so cache schedules full background harvest');

  releaseSlow([]);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(ctx.WS_SNAP.size, 0, 'WS_SNAP must clean up after withSources settles');
});

test('435 findTmdbInfo never caches id:0 for 24h, skyYear/yearForTmdb never cache 0, and nameForTmdb avoids 10min transient blackouts', async () => {
  let tmdbFail = true;
  const memo = new Map();
  const ctx = {
    Promise, Map, Set, Object, Number, Date, Math, String, Array, JSON, Error,
    encodeURIComponent, parseInt, setTimeout, clearTimeout,
    CINEMETA: 'https://v3-cinemeta.strem.io',
    TMDBP: 'https://tmdb-mirror.example',
    memo,
    pending: new Map(),
    T2IFLIGHT: new Map(),
    SKY_YEARS: new Map(),
    YEAR_CACHE: new Map(),
    _shrink: m => m.clear(),
    memoGet(k, ttl) { const h = memo.get(k); return h && (Date.now() - h.ts) < ttl ? h.v : null; },
    memoSet(k, v) { memo.set(k, { ts: Date.now(), v }); },
    pooledGet: async url => {
      if (url.includes('cinemeta')) return JSON.stringify({ meta: { name: 'Inception', releaseInfo: '2010' } });
      throw new Error('mirror-down');
    },
    tmdbGet: async ep => {
      if (tmdbFail) throw new Error('timeout');
      if (ep.startsWith('/find/')) return JSON.stringify({ movie_results: [{ id: 27205, title: 'Inception', release_date: '2010-07-16' }] });
      return JSON.stringify({ id: 27205, title: 'Inception', release_date: '2010-07-16', imdb_id: 'tt1375666' });
    },
    tmdbSearchPick: async () => {
      if (tmdbFail) throw new Error('tmdb-down');
      return { id: 27205, name: 'Inception', year: 2010 };
    },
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

  // Tap 1 during transient TMDB outage: returns fallback name with id:0, does NOT poison find: memo
  const r1 = await ctx.findTmdbInfo('tt1375666', 'movie');
  assert.equal(r1.id, 0);
  assert.equal(r1.name, 'Inception');
  assert.equal(memo.has('find:tt1375666:movie'), false, 'id:0 must never be memoized in find: cache');

  const y1 = await ctx.skyYear(27205, false);
  const y2 = await ctx.yearForTmdb(27205, 'movie');
  const nm1 = await ctx.nameForTmdb(27205, 'movie');
  assert.equal(y1, 0);
  assert.equal(y2, 0);
  assert.equal(nm1, '');
  assert.equal(ctx.SKY_YEARS.has('movie:27205'), false, 'SKY_YEARS must never cache 0');
  assert.equal(ctx.YEAR_CACHE.has('mv:27205'), false, 'YEAR_CACHE must never cache 0');
  assert.equal(memo.has('nm:movie:27205:neg'), false, 'transient timeout must not set nm :neg cache');

  // Tap 2 immediately after TMDB recovers: succeeds with full id=27205, year=2010, name='Inception'
  tmdbFail = false;
  const r2 = await ctx.findTmdbInfo('tt1375666', 'movie');
  assert.equal(r2.id, 27205);
  assert.equal(await ctx.skyYear(27205, false), 2010);
  assert.equal(await ctx.yearForTmdb(27205, 'movie'), 2010);
  assert.equal(await ctx.nameForTmdb(27205, 'movie'), 'Inception');
});

test('435 dtTask and mlsTask wait for late cold metadata names (>2.6s) instead of returning empty', async () => {
  const dtCode = namedFunction(serverSrc, 'dtTask');
  const seenNames = [];
  const ctx = {
    Promise, Date, Map, Set, Number, String, Math, Array, Error,
    process: { env: {} },
    setTimeout,
    DBG: false,
    SDL_MS: 11400,
    DT_C: new Map(),
    DT_IDX: { generation: 'g1' },
    DT_SH: { on: true, man: {} },
    DT_ST: { hit: 0, noMatch: 0, cands: 0, idxReady: 0, proofOk: 0, proofFail: 0, fast: 0, watch: 0, last: '' },
    DT_INDEX: {
      resolve(names) {
        seenNames.push(...names);
        return null;
      },
    },
    mlsNorm: s => String(s || '').toLowerCase().trim(),
    mlsQ: () => 1080,
    mlsMB: () => '',
    dtIdxByTitle: () => null,
    dtJson: async () => ({ data: [] }),
    diag: () => {},
    _shrink: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(dtCode, ctx);

  let resolveLateInfo;
  const lateInfoP = new Promise(r => { resolveLateInfo = r; });
  const observedTimeouts = [];
  ctx.setTimeout = (fn, ms) => {
    observedTimeouts.push(ms);
    if (ms === 2200 && resolveLateInfo) {
      const r = resolveLateInfo;
      resolveLateInfo = null;
      setImmediate(() => r({ id: 999, name: 'Jujutsu Kaisen', year: 2020 }));
    }
    return setTimeout(fn, Math.min(ms, 20));
  };
  const neverNameP = new Promise(() => {});
  await ctx.dtTask(neverNameP, lateInfoP, 'series', 1, 1, 'https://addon.example');
  assert.ok(seenNames.includes('Jujutsu Kaisen'), 'dtTask must recover late cold metadata name via fallback wait');
  assert.ok(observedTimeouts.includes(2200), 'dtTask must enter the 2200ms cold-lookup fallback race');

  assert.match(namedFunction(serverSrc, 'mlsTask'), /Promise\.any\(cands\)/, 'mlsTask must also include bounded late-name recovery');
});

test('435 /cfg/ routes preserve __bg, __slow, __reqUrl; RT_INFLIGHT skips bg/slow; INFLIGHT_STREAM is lifecycle-safe; nethex srqCache is bounded', async () => {
  assert.match(serverSrc, /if \(_bgOn\) cfg\.__bg = 1;\s*if \(_slowOn\) cfg\.__slow = 1;/, '/cfg/ and bare routes must set cfg.__bg and cfg.__slow');
  assert.match(serverSrc, /cfg\.__reqUrl = \(cm2 \? '\/cfg\/' \+ cm2\[1\] : ''\) \+ p/, 'cfg.__reqUrl must retain /cfg/<b64> prefix');
  assert.match(serverSrc, /!FRESH && !\(cfg && \(cfg\.__bg \|\| cfg\.__slow\)\) && \/\^\\\/\(probe\\\/\)\?stream\\\/\(movie\|series\)\\\/\/\.test\(p\)/, 'RT_INFLIGHT must skip __bg and __slow harvests');
  assert.match(serverSrc, /if \(RT_INFLIGHT\.get\(kRT\) === pr\) RT_INFLIGHT\.delete\(kRT\)/, 'RT_INFLIGHT leader cleanup must check promise identity');
  assert.ok(!namedFunction(serverSrc, 'logReq').includes('INFLIGHT_STREAM'), 'logReq must not mutate INFLIGHT_STREAM via fragile route-in pairing');
  assert.match(serverSrc, /if \(srcPg && M4U_NEG && M4U_NEG\.set\)/, 'm4uStreams must only negative-cache when post HTML was actually fetched');
  assert.match(namedFunction(serverSrc, 'unifyCards'), /Promise\.all\(\[_Tp,\s*_Yp,\s*_Ep\]\)/, 'unifyCards must race _Tp, _Yp, and _Ep in parallel');

  // Verify nethex srqCache bound on non-good branch via VM
  const fnCode = namedFunction(nethexSrc, 'resultsFor');
  const srqCache = new Map();
  const nctx = {
    Date, Map, String,
    SRQ_TTL: 21600000,
    srqCache,
    n: s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''),
    search: async () => ({ body: { results: [{ title: 'Unrelated Geo Title' }] } }),
  };
  vm.createContext(nctx);
  vm.runInContext(fnCode, nctx);
  for (let i = 0; i < 215; i++) {
    await nctx.resultsFor('query_' + i);
  }
  assert.ok(srqCache.size <= 200, `nethex srqCache must stay <= 200 even on non-good results (got ${srqCache.size})`);
});
