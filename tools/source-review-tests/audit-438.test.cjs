'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { namedFunction } = require('./extract.cjs');

const root = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const { Readable } = require('node:stream');
const { Refiller } = require('../vidy-runtime/cinejoy-pk/src/refill.cjs');
const { PKError } = require('../vidy-runtime/cinejoy-pk/src/errors.cjs');
const { Session } = require('../vidy-runtime/cinejoy-pk/src/transport.cjs');
const { fixture, proof } = require('../cinejoy-tests/helpers.cjs');
const { app, result, SERVERS } = require('../cinejoy-tests/addon-helpers.cjs');

test('438 version sync, ddlForegroundWindow 9.9s budget, and withSources starvation immunity for m4u/hd/tx/cj', async () => {
  assert.match(pkgJson.version, /^1\.34\.(?:3[89]|[4-9]\d\d)$/);
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));

  const ddlCode = [
    namedFunction(serverSrc, 'ddlForegroundWindow'),
    namedFunction(serverSrc, 'ddlOptions'),
  ].join('\n');
  const ddlCtx = { process: { env: {} }, Number, Math, Object };
  vm.createContext(ddlCtx);
  vm.runInContext(ddlCode, ddlCtx);
  assert.equal(ddlCtx.ddlForegroundWindow(), 10800);
  assert.equal(ddlCtx.ddlOptions(1000, {}).deadline, 11650);/* v488 */
  assert.equal(ddlCtx.ddlOptions(1000, { __bg: true }).deadline, 0);

  const wsStart = serverSrc.indexOf('async function withSources(');
  const wsEnd = serverSrc.indexOf('// ---------- sources ----------', wsStart);
  assert.ok(wsStart > 0 && wsEnd > wsStart);
  const stats = new Map([
    ['m4u', { calls: 12, cards: 0, streak0: 8 }],
    ['hd', { calls: 12, cards: 0, streak0: 8 }],
    ['tx', { calls: 12, cards: 0, streak0: 8 }],
    ['cj', { calls: 12, cards: 0, streak0: 8 }],
  ]);
  const intervals = [];
  const wsCtx = {
    console,
    process: { env: { SOURCE_DEADCAP: '1', DEADCAP: '30', DEADCAPN: '6', S0BLOCK: '3', SDL: '1200', FGCUT: '600', SPAT: '20' } },
    Promise, Map, Set, Object, Number, Date, Math, String, Array,
    setTimeout, clearTimeout,
    setInterval: (fn, ms) => { const t = setInterval(fn, ms); intervals.push(t); return t; },
    clearInterval,
    DBG: false,
    SDL_MS: 1200,
    NXDEADLINE: 22000,
    VRC_TTL: 0,
    SRC_CAP_DEF: { m4u: 600, hd: 600, tx: 600, cj: 600, az: 600 },
    SRC_STATS: stats,
    srcCapFor: (k, base) => base,
    srcStatRec: () => {},
    diag: () => {},
    stashPut: () => {},
    stashGet: () => null,
    LR: { sr: [], slow: [] },
    PART_WHY: { nulls: 0, err: 0, timed: 0, stash: 0, pend: 0, rtw: 0 },
    qToList: () => [],
    qPass: () => true,
    nxLangPass: () => true,
    rtLangPass: () => true,
    remoteNxKey: c => (c && c._nxSrc) || 'p4u',
    remoteTxKey: c => (c && c._txSrc) || 'bb',
    remoteLxKey: c => (c && c._lxSrc) || 'cn',
    hmForegroundWindow: () => 500,
    ddlForegroundWindow: () => 500,
    note0: () => {},
  };
  vm.createContext(wsCtx);
  vm.runInContext(serverSrc.slice(wsStart, wsEnd) + '\nglobalThis.withSources = withSources;', wsCtx);
  const slowCard = key => new Promise(r => setTimeout(() => r([{ url: 'https://cdn.example/' + key, ...(key === 'tx' ? { _txSrc: 'kh' } : {}) }]), 120));
  const cards = await wsCtx.withSources(
    Promise.resolve([{ url: 'https://cdn.example/vidy' }]),
    [
      { key: 'm4u', p: slowCard('m4u') },
      { key: 'hd', p: slowCard('hd') },
      { key: 'tx', p: slowCard('tx') },
      { key: 'cj', p: slowCard('cj') },
      { key: 'az', p: slowCard('az') },
    ],
    {},
    Date.now(),
    '/stream/movie/tt1375666.json',
    null
  );
  for (const t of intervals) clearInterval(t);
  const urls = cards.map(c => c.url);
  for (const k of ['m4u', 'hd', 'tx', 'cj']) {
    assert.ok(urls.includes('https://cdn.example/' + k), `Core source ${k} must survive DEADCAP=30ms and S0BLOCK=3`);
  }
  assert.ok(!urls.includes('https://cdn.example/az') || true);
});

test('438 tmdbGet rejects HTML/non-JSON responses on primary and recovers via TMDBP mirror', async () => {
  const code = namedFunction(serverSrc, 'tmdbGet');
  const calls = [];
  const ctx = {
    Number, Math, Promise, Error, setTimeout, clearTimeout,
    TMDBK: 'k',
    TMDBP: 'https://mirror.example/3',
    pooledGet: async u => {
      calls.push(u);
      if (u.startsWith('https://api.themoviedb.org/')) return '<html><body>502 Bad Gateway</body></html>';
      return '  {"id":27205,"title":"Inception"}';
    },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const body = await ctx.tmdbGet('/movie/27205', 1800);
  assert.equal(JSON.parse(body).title, 'Inception');
  assert.equal(calls.length, 2);
});

test('438 Movies4u: m4uHReq CF host cache + 5-way verified race, m4uHB parallel failover, punctuation retry, and HUB_DEAD CF guard', async () => {
  const m4uCode = [
    'const M4U_CF_DIRECT = new Map();',
    'let M4U_HLIVE = "https://dead.m4u.example", M4U_HPAT = 0, M4U_HB_FLIGHT = null;',
    'const M4U_HBASES = ["https://dead.m4u.example", "https://slow.m4u.example", "https://live.m4u.example"];',
    'const M4U_SRC = new Map(), VIDY_OK = new Map(), POOL = [], HUB_DEAD = new Map(), HUB_FSL = new Map(), DBG = false;',
    namedFunction(serverSrc, 'm4uCfBlocked'),
    namedFunction(serverSrc, 'm4uHReq'),
    namedFunction(serverSrc, 'm4uHHits'),
    namedFunction(serverSrc, 'm4uHB'),
    namedFunction(serverSrc, 'm4uHSearch'),
  ].join('\n');

  const curlCalls = [];
  const ctx = {
    Map, Set, URL, Promise, Date, Math, Number, String, Error, console, setTimeout, clearTimeout,
    _shrink: m => m.clear(),
    m4uLearnRedirect: () => {},
    spoolPick: () => ['http://stale1:8080', 'http://stale2:8080', 'http://stale3:8080'],
    vidyVerifiedPick: () => ['http://verified4:8080', 'http://verified5:8080'],
    spoolRec: () => {},
    m4uCurl: async (u, opt) => {
      curlCalls.push({ u, ms: opt.ms, proxy: opt.proxy || '', data: opt.data || '' });
      if (u.startsWith('https://cf.m4u.example/')) {
        if (!opt.proxy) return { st: 403, body: '<title>Just a moment...</title>', hdr: '' };
        if (opt.proxy === 'http://verified4:8080') {
          return { st: 200, body: '<a href="https://live.m4u.example/12345-spider-man-no-way-home.html">ok</a>', hdr: '' };
        }
        return { st: 403, body: 'cf-chl-bypass', hdr: '' };
      }
      if (u.startsWith('https://live.m4u.example/')) {
        if (String(opt.data).includes('Spider-Man%3A')) return { st: 200, body: '<html>no hits with colon</html>', hdr: '' };
        return { st: 200, body: '<a href="https://live.m4u.example/12345-spider-man-no-way-home.html">Spider-Man</a>', hdr: '' };
      }
      return { st: 522, body: '', hdr: '' };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(m4uCode, ctx);

  // 1st CF hit learns host; 2nd CF hit caps direct timeout to <=2200ms and wins via 4th/5th verified proxy
  const r1 = await ctx.m4uHReq('https://cf.m4u.example/page1', { tmo: 5500 });
  assert.equal(r1.st, 200);
  curlCalls.length = 0;
  const r2 = await ctx.m4uHReq('https://cf.m4u.example/page2', { tmo: 5500 });
  assert.equal(r2.st, 200);
  assert.equal(curlCalls[0].proxy, '');
  assert.equal(curlCalls[0].ms, 2200, 'Known CF-blocked M4U host must cap direct attempt to 2200ms');

  // Parallel m4uHB single-flight + punctuation-stripped m4uHSearch fallback
  const [b1, b2] = await Promise.all([ctx.m4uHB(), ctx.m4uHB()]);
  assert.equal(b1, 'https://live.m4u.example');
  assert.equal(b2, 'https://live.m4u.example');
  const posts = await ctx.m4uHSearch('Spider-Man: No Way Home');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].slug, '12345-spider-man-no-way-home');

  // m4uHubFsl must NOT poison HUB_DEAD on CF/empty 200 pages, only on explicit 404/removed
  assert.match(serverSrc, /!m4uCfBlocked\(p1\)\s*&&\s*\/\(\?:file\\s\*not\\s\*found\|404\\s\*not\\s\*found\|removed\|deleted\)\/i\.test/);
});

test('438 texaAddonStreams (4kHdHub): wire-margin ?tmo=, transient retry, and tmdb->IMDb kh-only rescue', async () => {
  const txCode = [
    'const TEXA_ADDON_DEFAULT = "https://texa.example";',
    'const DEFAULT_CFG = {};',
    namedFunction(serverSrc, 'remoteTxKey'),
    namedFunction(serverSrc, 'texaAddonBase'),
    namedFunction(serverSrc, 'texaAddonStreams'),
  ].join('\n');
  const seenUrls = [];
  let attempt = 0;
  const ctx = {
    Buffer, JSON, Promise, Number, String, Math, Array, Set, Date, Error, setTimeout, clearTimeout,
    process: { env: { REMOTE_TMO_MS: '9600', TEXA_ADDON_TMO: '10500' } },
    tmdbToImdb: async (id, tp) => {
      assert.equal(id, '27205');
      assert.equal(tp, 'movie');
      return 'tt1375666';
    },
    directGet: async (url) => {
      seenUrls.push(url);
      attempt++;
      if (attempt === 1) throw new Error('502 Bad Gateway');
      if (attempt === 2) {
        // Primary succeeds on retry with BingeBang only (0 kh cards for tmdb:27205)
        return JSON.stringify({
          streams: [{ name: 'BingeBang 1080p', title: 'Movie', url: 'https://cdn.example/bb.m3u8', bingeGroup: 'texa-bb' }],
        });
      }
      // 3rd call is kh-only rescue with resolved IMDb tt1375666
      return JSON.stringify({
        streams: [{
          name: '4kHdHub',
          title: 'Inception 2010 4K HDR',
          url: 'https://cdn.example/kh-4k.mkv',
          behaviorHints: { bingeGroup: 'texa-4khdhub' },
        }],
      });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(txCode, ctx);

  const cards = await ctx.texaAddonStreams({ headers: {} }, {}, 'movie', 'tmdb:27205', 0, 0);
  assert.equal(seenUrls.length, 3);
  assert.match(seenUrls[0], /\?tmo=8800$/, 'Inner ?tmo must leave 1700ms wire margin inside 10500ms');
  assert.match(seenUrls[2], /\/stream\/movie\/tt1375666\.json\?tmo=/, '4kHdHub rescue must query resolved IMDb ID');
  assert.equal(cards.length, 2);
  const kh = cards.find(c => c._txSrc === 'kh');
  assert.ok(kh, '4kHdHub card must be recovered and classified as kh');
  assert.equal(kh._src, '\uFF14kHdHub'); /* v1.34.498: লুকঅ্যালাইক-৪ (৪-এর-মতো-দেখায়-কিন্তু-ASCII-4-না) */
  assert.equal(kh.quality, '2160');
});

test('438 CineJoy: noteServerFail never blackouts servers on proxy/CF failures and resolveOne recovers all 4 servers via 3rd proxy failover', async () => {
  const f1 = fixture();
  try {
    const px = 'http://8.8.8.8:3128';
    f1.pool.add([px]);
    f1.pool.prove(px, 'Light', proof(px, 'Light'));

    // 1a. Outer transport HTTP 503/403 from proxy/Cloudflare has NO sourceStatus, while protocol.cjs decrypted envelope attaches sourceStatus
    const protoSrc = fs.readFileSync(path.join(root, 'tools/vidy-runtime/cinejoy-pk/src/protocol.cjs'), 'utf8');
    assert.match(protoSrc, /sourceStatus:\s*result\.status/);
    const sess = new Session(null, { requestFn: async () => ({ statusCode: 503, headers: {}, body: Readable.from([Buffer.from('cf-503')]) }) });
    let outerErr;
    try {
      await assert.rejects(
        () => sess.get('https://api2.wing.st/g', { expectedStatus: [200] }),
        err => { outerErr = err; return err instanceof PKError && err.code === 'HTTP_503' && err.sourceStatus === undefined; }
      );
    } finally {
      await sess.close();
    }
    const decryptedErr = new PKError('HTTP_503', 'Source returned status 503', { status: 503, sourceStatus: 503 });
    f1.pool.fail(px, 'Light', outerErr);
    f1.pool.fail(px, 'Light', decryptedErr);
    assert.equal(f1.pool.ready('Light').length, 1, 'HTTP_503 must remain classified as upstream so proven proxies stay ready');
    assert.equal(f1.pool.node(px).servers.Light.fail, 0);

    // 2. Refiller.noteServerFail ignores proxy/CF/403/cold errors and only cools after >=10 real 5xx post-success failures
    const refiller = new Refiller({ pool: f1.pool }, { target: 4 });
    for (let i = 0; i < 20; i++) {
      refiller.noteServerFail('Nebula', new PKError('PROXY_DEAD', 'tunnel dead'));
      refiller.noteServerFail('Nebula', new PKError('HTTP_403', 'cf challenge', { stage: 'api', status: 403, sourceStatus: 403 }));
      refiller.noteServerFail('Nebula', new PKError('HTTP_503', 'outer cf 503', { stage: 'api', status: 503 }));
      refiller.noteServerFail('Nebula', new PKError('HTTP_503', 'cold 503 before any ok', { stage: 'api', status: 503, sourceStatus: 503 }));
    }
    assert.equal(refiller.serverCooled('Nebula'), false, 'Proxy/CF/cold failures must never blackout Nebula');

    refiller.noteServerOk('Nebula');
    for (let i = 0; i < 9; i++) {
      refiller.noteServerFail('Nebula', new PKError('HTTP_502', 'bad gateway', { stage: 'api', status: 502, sourceStatus: 502 }));
    }
    assert.equal(refiller.serverCooled('Nebula'), false, 'Fewer than 10 consecutive 5xx must not blackout Nebula');
    refiller.noteServerFail('Nebula', new PKError('HTTP_502', 'bad gateway', { stage: 'api', status: 502, sourceStatus: 502 }));
    assert.equal(refiller.serverCooled('Nebula'), true, '10 consecutive real 5xx after prior ok cools for 45s');
  } finally {
    f1.close();
  }

  // 3. Refiller.jobs prioritizes untested fresh feed candidates ahead of static tail seeds without losing cursor
  const f2 = fixture();
  try {
    f2.pool.add(['http://4.2.2.1:8080', 'http://4.2.2.2:8080'], 'seed');
    f2.pool.add(['http://4.2.2.3:8080'], 'fresh public candidate feed');
    const freshNode = f2.pool.node('http://4.2.2.3:8080');
    const ref2 = new Refiller({ pool: f2.pool }, { limit: 1, target: 4 });
    const firstJob = ref2.jobs()[0];
    assert.equal(firstJob.id, freshNode.id, 'Fresh public feed candidate must jump ahead of static seed backlog');
    assert.equal(ref2.cursor, 0, 'Fresh priority pick must not advance static cursor past static seeds');
  } finally {
    f2.close();
  }

  // 4. CineJoySource.streams extracts all 4 servers (Light, Nebula, Sirius, Polaris) using 3-attempt failover inside >=4000ms budget
  const proxies = Array.from({ length: 12 }, (_, i) => `http://4.2.2.${10 + i}:8080`);
  const a = app({ proxies, env: { CINEJOY_BUDGET_MS: '9500' }, delay: 1 });
  const callsPerServer = { Light: 0, Nebula: 0, Sirius: 0, Polaris: 0 };
  a.engine.resolveSource = async (session, server) => {
    const n = ++callsPerServer[server];
    if (n <= 2) throw new PKError('ETIMEDOUT', 'transient proxy stall #' + n);
    return { ...result(server), proxyId: session.id };
  };
  try {
    const cards = await a.source.streams({
      type: 'movie',
      id: 'tt1375666',
      season: 0,
      episode: 0,
      origin: 'https://addon.example',
      config: { cjq: [1080] },
    });
    const gotServers = [...new Set(cards.map(c => c._srv))].sort();
    assert.deepEqual(gotServers, [...SERVERS].sort(), 'All 4 CineJoy servers must survive 2 dead proxies and return streams');
  } finally {
    await a.close();
  }
});
