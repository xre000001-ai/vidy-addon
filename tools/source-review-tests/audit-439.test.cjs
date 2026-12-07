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

test('439 version sync', () => {
  assert.match(pkgJson.version, /^1\.34\.4(?:3[9]|[4-9]\d)$/);
  assert.equal(pkgJson.version, '1.34.439');
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
});

test('439 pool/scheduler source anchors (srcKeyFor, SRC_PROBE, pxs/spool/race filters)', () => {
  // srcKeyFor: MovieLinkBD / MLSBD / BollyFlix / skymovies keys land in their own pools.
  assert.ok(serverSrc.includes("if (/^sky(?::|$)|skybap|skymovies/i.test(k)) return 'sky';"));
  assert.ok(serverSrc.includes("if (/^mlb(?::|$)|movielinkbd/i.test(k)) return 'mlb';"));
  assert.ok(serverSrc.includes("if (/^mls(?:link)?(?::|$)|mlsbd|savelinks|joya9links|gdxfiles|multicloudlinks/i.test(k)) return 'mls';"));
  assert.ok(serverSrc.includes("if (/^bf(?::|$)|bollyflix/i.test(k)) return 'bf';"));
  // SRC_PROBE probes MLSBD wp-json + BollyFlix search.
  assert.ok(serverSrc.includes("mls: { u: () => MLS_BASE + '/wp-json/wp/v2/search?search=inception&per_page=1'"));
  assert.ok(serverSrc.includes("bf: { u: () => BF_BASE + '/?s=inception'"));
  // pxsGet records the winning sticky node for later sessions.
  assert.ok(serverSrc.includes('st.lastPx = px; st.lastOkAt = Date.now();'));
  // pxsPick / spoolPick / racePool filter cooled nodes; racePool srcPool access is typeof-guarded.
  assert.ok(serverSrc.includes("if (typeof PX_COOL !== 'undefined' && (PX_COOL.get(c.px) || 0) > now) return false;"));
  assert.ok(serverSrc.includes("spMap = (srcKey && typeof srcPool === 'function') ? srcPool(srcKey) : null;"));
  const coolGuards = (serverSrc.match(/typeof PX_COOL !== 'undefined'/g) || []).length;
  assert.ok(coolGuards >= 4, `PX_COOL typeof guards expected >=4, got ${coolGuards}`);
  // m4uTextQ keeps the winner proxy in HOST_OK (never wipes it back to null).
  assert.ok(serverSrc.includes('const winPx = (pxsState(pxsKey) || {}).lastPx || stickyPx || null;'));
  assert.ok(serverSrc.includes('HOST_OK.set(host, { px: winPx, ts: Date.now() });'));
  assert.ok(!serverSrc.includes('HOST_OK.set(host, { px: null'), 'm4uTextQ must not wipe the sticky winner');
  // withSources: MovieLinkBD is core (streak0-immune) and exempt from DEADCAP.
  assert.ok(serverSrc.includes("if (k === 'mls' || k === 'mlb' || k === 'm4u' || k === 'hd' || k === 'tx' || k === 'cj') return true;"));
  assert.ok(serverSrc.includes("!['mls', 'mlb', 'hd', 'm4u', 'tx', 'cj'].includes(x.key)"));
  // hindmovie seed ingest reads src_pools.json including mls/mlb keys.
  const hmSrc = fs.readFileSync(path.join(root, 'tools/vidy-runtime/hindmovie.cjs'), 'utf8');
  assert.ok(hmSrc.includes("for (const k of ['hm', 'hs', 'hc', 'm4u', 'hd', 'mls', 'mlb'])"));
  // nethex benchSave writes live verified exits before the disk tail.
  const nxSrc = fs.readFileSync(path.join(root, 'nethex/mb-lib/pool.js'), 'utf8');
  assert.ok(nxSrc.includes('const rows = [...live, ...tail].slice(0, BENCH_MAX);'));
  assert.ok(nxSrc.includes('if (live.length < 6) return;'));
  // runtime_index keeps 720p in sav quality filtering.
  const rtSrc = fs.readFileSync(path.join(root, 'tools/mls-index-lab/runtime_index.js'), 'utf8');
  assert.ok(rtSrc.includes('const rank=q=>q===720?3:q===480?2:q===360?1:0;'));
  assert.ok(rtSrc.includes('return q===2160||q===1080||q===720;'));
  // gdx_watch resolves gdx·r2 /file/r2/ pages and r2.dev media.
  const gxSrc = fs.readFileSync(path.join(root, 'tools/mls-index-lab/gdx_watch.js'), 'utf8');
  assert.ok(gxSrc.includes('/file/r2/'));
  assert.ok(gxSrc.includes('r2\\.dev'));
  // Binding test contracts in tools/mlbd-index/test_direct.cjs stay untouched.
  const tdSrc = fs.readFileSync(path.join(root, 'tools/mlbd-index/test_direct.cjs'), 'utf8');
  assert.ok(tdSrc.includes('assert.equal(fetches.length,3)'));
  assert.ok(tdSrc.includes('assert.equal(resolved.mirrors.length,2)'));
  assert.ok(tdSrc.includes("seriesId.same('Bachelor Point"));
});

test('439 srcKeyFor maps new source keys into their own pools', () => {
  const ctx = { String, RegExp };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'srcKeyFor'), ctx);
  assert.equal(ctx.srcKeyFor('mlb:abc'), 'mlb');
  assert.equal(ctx.srcKeyFor('movielinkbd.com'), 'mlb');
  assert.equal(ctx.srcKeyFor('mls:x'), 'mls');
  assert.equal(ctx.srcKeyFor('savelinks.me'), 'mls');
  assert.equal(ctx.srcKeyFor('bf:x'), 'bf');
  assert.equal(ctx.srcKeyFor('bollyflix.in'), 'bf');
  assert.equal(ctx.srcKeyFor('skymovies.foo'), 'sky');
  assert.equal(ctx.srcKeyFor('skybap'), 'sky');
  assert.equal(ctx.srcKeyFor('m4u:x'), 'm4u');
  assert.equal(ctx.srcKeyFor('hd:x'), 'hd');
});

test('439 pxsPick and spoolPick skip cooled/banned nodes during exploration', () => {
  const now = Date.now();
  const pickCtx = {
    Date, Math, Array, Number,
    pxsRank: () => [],
    POOL: [{ px: 'cool-px', ms: 100 }, { px: 'g1', ms: 200 }, { px: 'g2', ms: 210 }],
    PX_SITE: new Set(['cool-px', 'g1', 'g2']),
    pxScore: (_p, ms) => ms,
    PX_COOL: new Map([['cool-px', now + 60000]]),
    PX_RUN: new Map(),
  };
  vm.createContext(pickCtx);
  vm.runInContext(namedFunction(serverSrc, 'pxsPick'), pickCtx);
  const picked = Array.from(pickCtx.pxsPick('k', 2));
  assert.deepEqual(picked, ['g1', 'g2'], 'cooled node must never be explored while healthy nodes exist');

  const spCtx = {
    Date, Map, Set, Math, Number, String, Array,
    srcPool: () => new Map([['ban-px', { ban: now + 60000 }]]),
    spoolFresh: () => false,
    POOL: [{ px: 'ban-px', ms: 100 }, { px: 'cool-px', ms: 110 }, { px: 'ok-px', ms: 200 }],
    PX_SITE: new Set(['ban-px', 'cool-px', 'ok-px']),
    pxScore: (_p, ms) => ms,
    PX_COOL: new Map([['cool-px', now + 60000]]),
    PX_RUN: new Map(),
  };
  vm.createContext(spCtx);
  vm.runInContext(namedFunction(serverSrc, 'spoolPick'), spCtx);
  const spPicked = Array.from(spCtx.spoolPick('mlb', 1));
  assert.deepEqual(spPicked, ['ok-px'], 'source-pool ban and global PX_COOL must both exclude nodes');
});

test('439 racePool excludes srcPool-banned and cooled nodes and still runs without srcPool', async () => {
  const now = Date.now();
  const fetched = [];
  const mkCtx = (withSrcPool) => {
    const ctx = {
      Date, Promise, Map, Set, Math, Error, String, Number, setTimeout, clearTimeout,
      POOL: [
        { px: 'ban-px', ms: 100 }, { px: 'cool-px', ms: 110 },
        { px: 'good-a', ms: 200 }, { px: 'good-b', ms: 210 }, { px: 'good-c', ms: 220 },
      ],
      PX_RUN: new Map(),
      PX_SITE: new Set(['ban-px', 'cool-px', 'good-a', 'good-b', 'good-c']),
      PX_COOL: new Map([['cool-px', now + 60000]]),
      pxScore: (_px, ms) => ms,
      spoolPick: () => [],
      mmResolveEmpty: () => false,
      spoolRec: () => {},
      pxRec: () => {},
      proxiedGet: (px) => {
        fetched.push(px);
        if (px === 'good-a') return new Promise(r => setTimeout(() => r('valid-body'), 5));
        return new Promise(() => {});
      },
    };
    if (withSrcPool) ctx.srcPool = () => new Map([['ban-px', { ban: now + 60000 }]]);
    return ctx;
  };
  const ctx1 = mkCtx(true);
  vm.createContext(ctx1);
  vm.runInContext(namedFunction(serverSrc, 'racePool'), ctx1);
  const won = await ctx1.racePool('https://site.example/page', 2, 1500, 'mlb', b => b.startsWith('valid'));
  assert.equal(won.px, 'good-a');
  assert.ok(!fetched.includes('ban-px'), 'srcPool-banned node must not be raced');
  assert.ok(!fetched.includes('cool-px'), 'PX_COOL node must not be raced');

  // No srcPool in ctx: the typeof guard must keep racePool alive (no ReferenceError).
  // Without srcPool there is no ban info, so any candidate may be raced — just prove it runs.
  fetched.length = 0;
  const ctx2 = mkCtx(false);
  ctx2.proxiedGet = px => { fetched.push(px); return Promise.resolve('valid-body'); };
  vm.createContext(ctx2);
  vm.runInContext(namedFunction(serverSrc, 'racePool'), ctx2);
  const won2 = await ctx2.racePool('https://site.example/page', 2, 800, 'mlb', b => b.startsWith('valid'));
  assert.equal(won2.body, 'valid-body');
  assert.ok(fetched.length >= 1);
});

test('439 mlsPoolFetch winner aborts siblings without false penalties', async () => {
  const aborted = [];
  const penalties = [];
  const ctx = {
    Date, Promise, Math, String, Number, Set, Error, setTimeout, clearTimeout,
    process: { env: {} },
    pxsKeyOf: () => 'k',
    srcKeyFor: () => 'mls',
    spoolPick: (k) => (k === 'mls' ? ['p-slow', 'p-fast'] : []),
    pxsPick: () => [],
    mlsPxBest: () => [],
    VIDY_OK: new Map(),
    POOL: [],
    proxiedGet: (px, _u, _t, _a, _b, _c, tok) => {
      if (px === 'p-fast') return Promise.resolve('valid-long-body');
      return new Promise((_res, rej) => {
        tok.onAbort(() => {
          aborted.push(px);
          rej(Object.assign(new Error('aborted'), { aborted: true }));
        });
      });
    },
    spoolRec: (_k, px, ok) => { if (!ok) penalties.push(px); },
    pxsRec: (_k, px, ok) => { if (!ok) penalties.push(px); },
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'mlsPoolFetch'), ctx);
  const body = await ctx.mlsPoolFetch('https://savelinks.me/x', 3000, b => b.length > 10);
  assert.equal(body, 'valid-long-body');
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(aborted, ['p-slow'], 'losing sibling must be aborted by the winner');
  assert.ok(!penalties.includes('p-slow'), 'aborted sibling must not be penalized');
});

test('439 pxsGet records lastPx/lastOkAt for the winning node', async () => {
  const st = { m: new Map(), url: '' };
  const ctx = {
    Date, Promise, Math, String, Number, Error, setTimeout, clearTimeout,
    process: { env: {} },
    DBG: false,
    pxsKeyOf: () => 'k1',
    pxsState: () => st,
    srcKeyFor: () => 'mls',
    spoolPick: () => ['p1', 'p2'],
    pxsPick: () => [],
    srcPool: () => new Map(),
    proxiedGet: (px) => (px === 'p1' ? Promise.resolve('body-ok') : new Promise(() => {})),
    spoolRec: () => {},
    pxsRec: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'pxsGet'), ctx);
  const body = await ctx.pxsGet('https://x/y', { key: 'k1', n: 2, tmo: 1000 });
  assert.equal(body, 'body-ok');
  assert.equal(st.lastPx, 'p1');
  assert.ok(st.lastOkAt > 0);
});

test('439 m4uTextQ keeps the winning proxy in HOST_OK (winPx, never null)', async () => {
  const hostOk = new Map();
  const ctx = {
    Date, Promise, Math, String, Number, Error, console, setTimeout, clearTimeout,
    process: { env: {} },
    DBG: false,
    _hst: () => 'h1',
    HOST_PX: new Map(),
    HOST_D: new Map(),
    HOST_OK: hostOk,
    m4uTextD: async () => '',
    PXRACE_N: 0,
    PXRACE_MAX: 16,
    pxsGet: async () => 'x'.repeat(200),
    pxsState: () => ({ lastPx: 'px-win' }),
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'm4uTextQ'), ctx);
  const body = await ctx.m4uTextQ('https://m4u.example/file', null, 3000);
  assert.equal(body.length, 200);
  assert.equal(hostOk.get('h1').px, 'px-win', 'sticky winner must survive the success path');
  assert.ok(hostOk.get('h1').ts > 0);
});

test('439 bfHealthyPxs filters PX_COOL/MM_COOL and includes bf spool nodes', () => {
  const now = Date.now();
  const bfProven = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
  const ctx = {
    Date, Map, Set, Math, Number, Array,
    BF_H2_BAD: new Map(),
    BF_H2_OK: new Set(),
    PX_BF: new Set(bfProven),
    PX_BF_BAD: new Map(),
    POOL: [
      { px: 'cooled', ms: 100 },
      { px: 'healthy', ms: 200 },
      { px: 'mm-cooled', ms: 150 },
    ],
    PX_RUN: new Map([['cooled', { ok: 5, fail: 0 }], ['healthy', { ok: 3, fail: 0 }]]),
    PX_COOL: new Map([['cooled', now + 60000]]),
    MM_POOL: [{ px: 'mm-cooled', ms: 120 }],
    MM_RUN: new Map([['mm-cooled', { ok: 4, fail: 0 }]]),
    MM_COOL: new Map([['mm-cooled', now + 60000]]),
    pxScore: (_p, ms) => ms,
    mmScore: (_p, ms) => ms,
    bfIpCount: () => 0,
    spoolPick: (k) => (k === 'bf' ? ['spool-px'] : []),
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'bfHealthyPxs'), ctx);
  const out = ctx.bfHealthyPxs(20);
  for (const px of bfProven) assert.ok(out.includes(px), 'bf-proven node missing: ' + px);
  assert.ok(out.includes('spool-px'), 'bf spool node must be offered');
  assert.ok(out.includes('healthy'), 'healthy POOL node must be offered');
  assert.ok(!out.includes('cooled'), 'PX_COOL node must be excluded');
  assert.ok(!out.includes('mm-cooled'), 'MM_COOL node must be excluded');
});

test('439 withSources keeps MovieLinkBD (mlb) alive under streak0/DEADCAP pressure', async () => {
  const wsStart = serverSrc.indexOf('async function withSources(');
  const wsEnd = serverSrc.indexOf('// ---------- sources ----------', wsStart);
  assert.ok(wsStart > 0 && wsEnd > wsStart);
  const stats = new Map([
    ['mlb', { calls: 12, cards: 0, streak0: 8 }],
    ['az', { calls: 12, cards: 0, streak0: 8 }],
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
    SRC_CAP_DEF: { mlb: 600, az: 600 },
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
  const slowCard = key => new Promise(r => setTimeout(() => r([{ url: 'https://cdn.example/' + key }]), 120));
  const cards = await wsCtx.withSources(
    Promise.resolve([{ url: 'https://cdn.example/vidy' }]),
    [
      { key: 'mlb', p: slowCard('mlb') },
      { key: 'az', p: slowCard('az') },
    ],
    {},
    Date.now(),
    '/stream/movie/tt1375666.json',
    null
  );
  for (const t of intervals) clearInterval(t);
  const urls = cards.map(c => c.url);
  assert.ok(urls.includes('https://cdn.example/mlb'), 'mlb must survive DEADCAP=30ms and S0BLOCK=3');
});

test('439 mlsSav races only gd-less seeds and a gd-only seed still skips live scrape', async () => {
  const cut = (s, e) => serverSrc.slice(serverSrc.indexOf(s), serverSrc.indexOf(e, serverSrc.indexOf(s)));
  const timers = [];
  const ctx = {
    require: () => ({ mirror: () => null }),
    setTimeout: (fn, ms) => { const t = setTimeout(fn, Math.min(ms || 0, 20)); timers.push(t); return t; },
    mlsEnt: x => x,
    MLS_BASE: 'https://mlsbd.co',
    MLS_SAV_LOAD: [],
    DBG: false,
    mlsMarkDirty() {},
    _shrink() {},
    URL, console, Date, Set, Map, Math,
    mlsHost: u => new URL(u).hostname,
    mlsHrefs: (s, b) => [...String(s).matchAll(/href="([^"]+)"/g)].map(x => new URL(x[1], b).href),
    requests: [],
    mlsGet: async (url) => {
      ctx.requests.push(url);
      return { body: ' '.repeat(4100) + '<a href="https://gdflix.dev/file/NEW">x</a>' };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(cut('const MLS_SAV = new Map', '// gdflix রেজলভ') + '\nglobalThis.fetchPage = mlsSav;', ctx);
  try {
    // gd-less (mcl-only) seed + ms>=3500 => live race runs and the fresh gd result wins.
    ctx.require = () => ({
      mirror: () => ({ gd: [], mcl: ['https://new3.multicloudlinks.com/view/SEED'], gdx: [], hub: [], hosts: [] }),
    });
    const fresh = await ctx.fetchPage('mclseed', 5000);
    assert.equal(fresh.gd.length, 1, 'gd-less seed must be upgraded by the foreground race');
    assert.equal(ctx.requests.filter(u => u.endsWith('/mclseed')).length, 1);
    // gd-only seed => zero live requests (binding test_joya_source contract).
    ctx.setTimeout = () => ({});
    ctx.require = () => ({
      mirror: id => (id === 'gdonly' ? { gd: ['https://gdflix.dev/file/Z'], mcl: [], gdx: [], hub: [], hosts: ['gdflix.dev'] } : null),
    });
    const seeded = await ctx.fetchPage('gdonly', 5000);
    assert.equal(seeded.gd[0], 'https://gdflix.dev/file/Z');
    assert.ok(!ctx.requests.some(u => u.endsWith('/gdonly')), 'gd-only indexed mirror must skip live scrape');
  } finally {
    for (const t of timers) clearTimeout(t);
  }
});

test('439 mlsGd cache hit preserves srv and fresh all-mirrors', async () => {
  const start = serverSrc.indexOf('async function mlsGd(link, ms, px) {');
  const end = serverSrc.indexOf('// Validate pack identity', start);
  assert.ok(start > 0 && end > start);
  const freshFn = c => Date.now() - (c && c.ts || 0) < 1000;
  const ctx = {
    Date, Math, Object, Array, Promise, Error,
    require: () => ({ fresh: freshFn }),
    mlsGdId: u => (/\/file\/([A-Za-z0-9]+)/.exec(String(u)) || [])[1] || String(u),
    MLS_GD: new Map([
      ['abc1', { ok: true, direct: 'https://d1', size: 1, ct: 'video/mp4', srv: 'gdflix·worker', ts: Date.now(), all: [{ direct: 'https://d2', ts: Date.now() }] }],
      ['abc2', { ok: true, direct: 'https://e1', size: 1, ct: 'video/mp4', srv: 'gdflix·worker2', ts: Date.now(), all: [{ direct: 'https://e2', ts: Date.now() - 60000 }] }],
    ]),
    mlsGdOnce: async () => { throw new Error('cache hit must not resolve live'); },
    mlsGdPoll: async () => { throw new Error('cache hit must not poll'); },
    mlsGdBg: () => { throw new Error('cache hit must not spawn bg'); },
  };
  vm.createContext(ctx);
  vm.runInContext(serverSrc.slice(start, end) + '\nglobalThis.mlsGd = mlsGd;', ctx);
  const r1 = await ctx.mlsGd('https://gdflix.dev/file/abc1', 4000);
  assert.equal(r1.route, 'cache');
  assert.equal(r1.srv, 'gdflix·worker', 'cache hit must preserve srv label');
  assert.equal(r1.all.length, 1, 'fresh sibling mirror must survive the cache hit');
  const r2 = await ctx.mlsGd('https://gdflix.dev/file/abc2', 4000);
  assert.equal(r2.route, 'cache');
  assert.equal(r2.srv, 'gdflix·worker2');
  assert.equal(r2.all, undefined, 'stale sibling mirror must be dropped');
});

test('439 mlsGdBg emits one card per mirror in r.all', async () => {
  const start = serverSrc.indexOf('function mlsGdBg(fileUrl, id) {');
  const end = serverSrc.indexOf('const MLS_GD_FILE_FLIGHT', start);
  assert.ok(start > 0 && end > start);
  const appended = [];
  const timers = [];
  const ctx = {
    Date, Math, Object, Array, Promise, Error, Set, Map, console,
    require: () => ({ fresh: () => false }),
    DBG: false,
    process: { env: {} },
    setTimeout: (fn, ms) => { const t = setTimeout(fn, Math.min(ms || 0, 10)); timers.push(t); return t; },
    clearTimeout,
    MLS_GBG: new Set(),
    MLS_GD: new Map(),
    MLS_GD_CTX: new Map([['id1', { title: 'T', q: 720, INFO: {}, NAME: 'N', type: 'movie', s: 0, e: 0, ck: 'ck1' }]]),
    mlsGdOnce: async () => ({ ok: true, all: [{ direct: 'https://a' }, { direct: 'https://b' }], srv: 'x' }),
    mlsMarkDirty: () => {},
    mlsMakeCard: r => ({ r }),
    mlsAppendCard: (ck, c) => appended.push({ ck, c }),
  };
  vm.createContext(ctx);
  vm.runInContext(serverSrc.slice(start, end) + '\nglobalThis.mlsGdBg = mlsGdBg;', ctx);
  try {
    ctx.mlsGdBg('https://gdflix.dev/file/x', 'id1');
    await new Promise(r => setTimeout(r, 60));
    assert.equal(appended.length, 2, 'every mirror in r.all must become a card');
    assert.equal(appended[0].ck, 'ck1');
    assert.ok(ctx.MLS_GD.has('id1'), 'bg result must be cached');
    assert.ok(!ctx.MLS_GBG.has('id1'), 'bg flight must be released');
  } finally {
    for (const t of timers) clearTimeout(t);
  }
});

test('439 mlsWatchSlow adds action=watch, accepts direct fsl/r2 hosts, title fallback, probes 5', async () => {
  const start = serverSrc.indexOf('async function mlsWatchSlow(link, ms, px) {');
  const end = serverSrc.indexOf('async function mlsWatchFast(', start);
  assert.ok(start > 0 && end > start);
  const pad = ' '.repeat(900);
  let currentBody = '';
  let proveCalls = 0;
  const ctx = {
    URL, Date, Math, Promise, String, Number, Error, setTimeout, clearTimeout, console,
    DBG: false,
    mlsGet: async u => ({ st: 200, body: currentBody, url: u }),
    mlsCurl: async () => ({ st: 0, body: '' }),
    mlsHrefs: (s, b) => [...String(s).matchAll(/href="([^"]+)"/g)].map(x => new URL(x[1], b).href),
    mlsHost: u => new URL(u).hostname,
    mlsEnt: x => x,
    mlsProve: async () => { proveCalls++; return { ok: true, size: 123, ct: 'video/mp4' }; },
  };
  vm.createContext(ctx);
  vm.runInContext(serverSrc.slice(start, end) + '\nglobalThis.mlsWatchSlow = mlsWatchSlow;', ctx);

  // 1) multidownload link without action => watch variant wins; <title> supplies meta.
  currentBody = pad + '<title>Britto S01E05 720p | MultiCloud</title>' +
    '<a href="https://dl1.multidownload.lol/d/xyz">dl</a>';
  let r = await ctx.mlsWatchSlow('https://new3.multicloudlinks.com/view/abc', 6000);
  assert.ok(r, 'watch candidate must resolve');
  assert.ok(r.direct.includes('action=watch'), 'multidownload link must be raced with action=watch');
  assert.equal(r.q, 720);
  assert.equal(r.season, 1);
  assert.equal(r.episode, 5);
  assert.equal(r.filename, 'Britto S01E05 720p');
  assert.equal(r.all.length, 2);

  // 2) direct fsl host is a valid candidate.
  currentBody = pad + '<a href="https://fsl.example.com/abc">x</a>';
  r = await ctx.mlsWatchSlow('https://new3.multicloudlinks.com/view/abc', 6000);
  assert.ok(r, 'direct fsl candidate must resolve');
  assert.equal(r.direct, 'https://fsl.example.com/abc');

  // 3) at most 5 candidates are probed.
  proveCalls = 0;
  currentBody = pad +
    '<a href="https://dl1.multidownload.lol/d/1">a</a>' +
    '<a href="https://dl2.multidownload.lol/d/2">b</a>' +
    '<a href="https://dl3.multidownload.lol/d/3">c</a>';
  await ctx.mlsWatchSlow('https://new3.multicloudlinks.com/view/abc', 6000);
  assert.equal(proveCalls, 5, 'mlsWatchSlow must probe cands.slice(0, 5)');
});

test('439 MLSBD task/getRaw/gd source anchors', () => {
  // mlsSav: live race only when the seed lacks gd (and budget allows).
  assert.ok(serverSrc.includes('!(seed.gd && seed.gd.length) && (ms || 0) >= 3500'));
  // mlsGdBg: every mirror in r.all becomes a card.
  assert.ok(serverSrc.includes('const list = (Array.isArray(r.all) && r.all.length) ? r.all : [r];'));
  // mlsGetRaw: sticky fast-path respects explicit proxy + dead-curl guard, preserves cu.eu, px pref follows opt.proxy.
  assert.ok(serverSrc.includes("(!opt.proxy || good === 'px:' + opt.proxy)"));
  assert.ok(serverSrc.includes("good === 'curl' && !dead"));
  assert.ok(serverSrc.includes('fastUrl = cu.eu || u'));
  assert.ok(serverSrc.includes("!opt.proxy && !dead && good.indexOf('px:') !== 0"));
  assert.ok(serverSrc.includes("pxGood = !opt.proxy && good.indexOf('px:') === 0 ?"));
  assert.ok(serverSrc.includes('pxRaceList = opt.proxy ? pxs.slice(0, 2) : pxGood.slice(0, isMlsHost ? 3 : 3)'));
  // mlsTask: card cap 28, tiny-search hits capped at 4, okPost0 short-circuit, 720p kept, savTop 8, perHostCap.
  assert.ok(serverSrc.includes('Number(process.env.MLSN || 28)'));
  assert.ok(serverSrc.includes('ids.filter(x => okPost0(x.title)).slice(0, 4)'));
  assert.ok(serverSrc.includes('if (arr.some(p => p && okPost0(p.title)))'));
  assert.ok(serverSrc.includes('return q === 2160 || q === 1080 || q === 720;'));
  assert.ok(serverSrc.includes('Number(process.env.MLSSAVTOP || 8)'));
  assert.ok(serverSrc.includes('const perHostCap = savTop.length <= 6 ? 2 : 1;'));
  assert.ok(serverSrc.includes('for (const u of (x.gdx || []).slice(0, perHostCap))'));
  assert.ok(serverSrc.includes('for (const u of (x.mcl || []).slice(0, perHostCap))'));
  assert.ok(serverSrc.includes('for (const u of (x.hub || []).slice(0, perHostCap))'));
  // The gd slice stays 1 (binding test-gd-unknown-quality contract).
  const gdSlice = (serverSrc.match(/for \(const u of \(x\.gd \|\| \[\]\)\.slice\(0, 1\)\)/g) || []).length;
  assert.ok(gdSlice >= 2, `gd slice(0,1) sites expected >=2, got ${gdSlice}`);
});

test('439 MovieLinkBD mlbdGet in-flight coalescing and expanded mirror TLDs', async () => {
  const code = namedFunction(serverSrc, 'mlbdGet');
  const fetches = [];
  const mlsCalls = [];
  const ctx = {
    Promise, URL, Date, Math, Number, String, Object, Error, setTimeout, clearTimeout, console,
    process: { env: {} },
    DBG: false,
    UA: 'vidy-test',
    MLBD_NET_METRICS: { curlOk: 0, curlFail: 0, proxyOk: 0, queueTimeout: 0 },
    diag: () => {},
    hostOK: () => {},
    hostFail: () => {},
    hostBad: () => false,
    mlbdLimit: fn => fn(undefined),
    racePool: async () => { throw new Error('no-proxy'); },
    mlsCurl: async u => { mlsCalls.push(u); return { st: 200, body: 'x'.repeat(300), hdr: '', eu: u }; },
    require: () => ({ valid: () => true, canonicalMirror: x => x }),
    fetch: async u => {
      fetches.push(u);
      await new Promise(r => setTimeout(r, 15));
      return { status: 200, headers: { get: () => '' }, text: async () => 'BODY-OK' };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(code + '\nglobalThis.mlbdGet = mlbdGet;', ctx);

  // Expanded TLD (.fun) goes through the curl transport.
  const mirrorRes = await ctx.mlbdGet('https://new3.movielinkbd.fun/file/ABC', { ms: 3000 });
  assert.equal(mirrorRes.st, 200);
  assert.deepEqual(mlsCalls, ['https://new3.movielinkbd.fun/file/ABC'], '.fun mirror must use curl path');
  assert.equal(fetches.length, 0);

  // Unknown TLD (.xyz) is not a mirror: falls through to plain fetch, no curl.
  const xyzRes = await ctx.mlbdGet('https://new3.movielinkbd.xyz/file/ABC', { ms: 3000 });
  assert.equal(xyzRes.st, 200);
  assert.equal(mlsCalls.length, 1, '.xyz must not use the mirror curl path');
  assert.equal(fetches.length, 1);

  // In-flight sharing: two concurrent same-URL calls share one fetch.
  const u = 'https://other.example/file/Q1';
  const [a, b] = await Promise.all([ctx.mlbdGet(u), ctx.mlbdGet(u)]);
  assert.equal(a.st, 200);
  assert.equal(b.st, 200);
  assert.equal(a.body, b.body);
  assert.equal(fetches.filter(x => x === u).length, 1, 'concurrent same-URL calls must coalesce');
  assert.equal(typeof ctx.mlbdGet._fl, 'object');
  assert.equal(typeof ctx.mlbdGet._fl.get, 'undefined', '_fl must be a plain object, not a Map');
  // After settlement the flight entry is released.
  await ctx.mlbdGet(u);
  assert.equal(fetches.filter(x => x === u).length, 2, 'a later call must fetch again');
  // opt.headers opts out of sharing.
  const u2 = 'https://other.example/file/Q2';
  await Promise.all([
    ctx.mlbdGet(u2, { headers: { 'X-A': '1' } }),
    ctx.mlbdGet(u2, { headers: { 'X-A': '1' } }),
  ]);
  assert.equal(fetches.filter(x => x === u2).length, 2, 'opt.headers must bypass coalescing');
});

test('439 MovieLinkBD mlbdOne/mlbdStreams/queue source anchors', () => {
  // Queue: 12/48/4500 + raised xc/worker probe limits.
  assert.ok(serverSrc.includes('Math.min(12,Number(process.env.MLBDC || 10))),maxQueue:48,waitMs:4500'));
  // mlbdGet: expanded TLD regex, plain-object in-flight map, canShare gate.
  assert.ok(serverSrc.includes('movielinkbd\\.(?:com|at|app|cc|net|fun|li|to|mom|icu|lat|de|tv)'));
  assert.ok(serverSrc.includes('const canShare = !opt.fastSeed && opt.body !== false && !opt.headers;'));
  assert.ok(serverSrc.includes('mlbdGet._fl || (mlbdGet._fl = {})'));
  // mlbdOne: 5 buttons, pixeldrain /u/ -> /api/file/ rewrite, parallel picks, hub drive|video, allSettled+6800 timer.
  assert.ok(serverSrc.includes('Number(process.env.MLBDBTN||5)'));
  assert.ok(serverSrc.includes("replace(/^https?:\\/\\/(pixeldrain\\.(?:com|dev))\\/u\\/([A-Za-z0-9]+)$/i, 'https://$1/api/file/$2')"));
  assert.ok(serverSrc.includes('await Promise.all(rootCands.map(c => pick(c.u, c.s, seed, c.s === \'MP4 Fast Cloud\' || c.s === \'FSL Worker\')));'));
  assert.ok(serverSrc.includes('await Promise.all(direct.map(c => pick(c.u, c.s, out)));'));
  assert.ok(serverSrc.includes('(?:drive|video)\\/[A-Za-z0-9_-]+'));
  assert.ok(serverSrc.includes('const baseGrace=Promise.allSettled(coreJobs).then('));
  assert.ok(serverSrc.includes('Math.min(6800,dl-Date.now()-600)'));
  // mlbdStreams: base+path file cache key, parallel page fetches, combined episode groups, usedPaths persistence.
  assert.ok(serverSrc.includes('const fKey = base + path;'));
  assert.ok(serverSrc.includes('MLBD_FILE_C.get(fKey)'));
  assert.ok(serverSrc.includes('const fetched = await Promise.all(paths.map(path => getF(path).then(f => [path, f])));'));
  assert.ok(serverSrc.includes('const epFileMatch = (fn) => {'));
  assert.ok(serverSrc.includes('const gs = (f.groups || []).filter(x => (x.s === SE || x.s === 0) && x.e === EP);'));
  assert.ok(serverSrc.includes('t = gs.reduce((acc, x) => acc.concat(x.toks || []), []);'));
  assert.ok(serverSrc.includes('if (!usedPaths.includes(path)) usedPaths.push(path);'));
  assert.ok(serverSrc.includes('paths: res.usedPaths || [res.usedPath]'));
  // Quality-tier interleave, 6 tokens, cap 24, partial collect 4200/950.
  assert.ok(serverSrc.includes('qOf(t)!==480'));
  assert.ok(serverSrc.includes('const seenTokQ = new Set(), tokPick = [];'));
  assert.ok(serverSrc.includes('const NTOK = Number(process.env.MLBDN || 6);'));
  assert.ok(serverSrc.includes('out.length >= Number(process.env.MLBDCAP || 24)'));
  assert.ok(serverSrc.includes('minMs:4200,quietMs:950'));
  assert.ok(serverSrc.includes('started:tokStarted'));
  // MLBD_PATH_C persists the multi-path list on save and validates it on load.
  assert.ok(serverSrc.includes('e.paths.filter(p => /^\\/(movie|series|anime|drama)\\/[A-Za-z0-9_-]+$/.test(String(p))).slice(0, 5)'));
  assert.ok(serverSrc.includes('paths: e.paths, ts: e.ts || now'));
});

test('439 proxy_validation accepts new TLDs and nested /file/ mirror bodies', () => {
  const pv = require(path.join(root, 'tools/mlbd-index/proxy_validation.cjs'));
  assert.equal(pv.canonicalMirror('https://new3.movielinkbd.fun/x', 'FB'), 'https://new3.movielinkbd.fun');
  assert.equal(pv.canonicalMirror('https://new4.movielinkbd.lat/x', 'FB'), 'https://new4.movielinkbd.lat');
  assert.equal(pv.canonicalMirror('https://evil.test/x', 'FB'), 'FB');
  const nestedBody = '<html>' + 'a'.repeat(200) + ' https://buzzheavier.com/file/xyz </html>';
  assert.equal(pv.valid(nestedBody, 'https://new3.movielinkbd.fun/file/AbC123'), true, 'nested /file/ page must validate');
  assert.equal(pv.valid('just a moment ' + 'x'.repeat(300), 'https://h/file/a'), false, 'CF challenge must be rejected');
});

test('439 runtime_index filterSavQuality keeps 720p alongside 1080p', () => {
  const rtSrc = fs.readFileSync(path.join(root, 'tools/mls-index-lab/runtime_index.js'), 'utf8');
  const ctx = { Map, Number, Array, Object };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(rtSrc, 'filterSavQuality'), ctx);
  const out1 = ctx.filterSavQuality([{ q: 1080, ep: 1 }, { q: 720, ep: 1 }, { q: 480, ep: 1 }, { q: 0, ep: 1 }]);
  const qs1 = out1.map(x => x.q);
  assert.ok(qs1.includes(720), '720p must survive when 1080p exists');
  assert.ok(qs1.includes(1080));
  assert.ok(!qs1.includes(480), '480p drops when >=720 exists');
  assert.ok(qs1.includes(0), 'unlabeled entries are kept');
  const out2 = ctx.filterSavQuality([{ q: 480, ep: 2 }, { q: 360, ep: 2 }]);
  assert.deepEqual(Array.from(out2, x => Number(x.q)), [480], 'best lower quality is kept when nothing >=720 exists');
});

test('439 gdx_watch resolves /file/r2/ pages and r2.dev media', () => {
  const gx = require(path.join(root, 'tools/mls-index-lab/gdx_watch.js'));
  assert.ok(gx.safePage('https://gdxfiles.com/file/r2/AbC123', 'https://gdxfiles.com/'), 'r2 page link must be accepted');
  assert.ok(gx.safePage('https://gdxfiles.com/file/pixeldrain/AbC', 'https://gdxfiles.com/'));
  assert.equal(gx.safePage('https://evil.test/file/r2/AbC', 'https://gdxfiles.com/'), '');
  assert.ok(gx.video('const videoUrl = "https://pub-1.r2.dev/x.mp4"'), 'r2.dev media must be accepted');
  assert.ok(gx.video('const videoUrl = "https://pub-1.r2.cloudflarestorage.com/x.mp4"'));
  assert.equal(gx.video('const videoUrl = "https://evil.test/x.mp4"'), '');
});

test('439 hindmovie ingestSeedPools reads object-map vidy pool and ts/ms src_pools', () => {
  const hmSrc = fs.readFileSync(path.join(root, 'tools/vidy-runtime/hindmovie.cjs'), 'utf8');
  const POOL = new Map();
  const _hmCands = [];
  const ctx = {
    Date, Set, Map, Math, Number, String, JSON, Object, Array, Error,
    fs: {
      readFileSync: p => {
        if (String(p) === 'VIDY') {
          return JSON.stringify({
            '1.2.3.4:8080': { ok: 1, ms: 400 },
            '5.6.7.8:8080': { ok: 0, ms: 0, ban: Date.now() + 999999 },
          });
        }
        if (String(p) === 'SRC') {
          return JSON.stringify({
            hm: { '9.9.9.9:3128': { ok: 2, ts: Date.now(), ms: 300 } },
            mlb: { '8.8.8.8:8080': { ms: 500 } },
          });
        }
        throw new Error('unexpected read ' + p);
      },
    },
    VIDY_POOL_FILE: 'VIDY',
    SRC_POOL_FILE: 'SRC',
    POOL,
    _hmCands,
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(hmSrc, 'ingestSeedPools'), ctx);
  ctx.ingestSeedPools();
  assert.ok(POOL.has('1.2.3.4:8080'), 'object-map vidy px must be ingested');
  assert.ok(!POOL.has('5.6.7.8:8080'), 'banned vidy px must be skipped');
  assert.equal(POOL.get('9.9.9.9:3128').cap.site, true, 'fresh hm src_pool px gets the site cap');
  assert.ok(POOL.has('8.8.8.8:8080'), 'mlb src_pool px must be ingested');
  assert.ok(_hmCands.includes('1.2.3.4:8080'));
  assert.ok(_hmCands.includes('8.8.8.8:8080'));
});
