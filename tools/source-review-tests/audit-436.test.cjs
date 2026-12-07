'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const nexaSrc = fs.readFileSync(path.join(ROOT, 'nexa.js'), 'utf8');
const nethexServerSrc = fs.readFileSync(path.join(ROOT, 'nethex/server.js'), 'utf8');
const nethexPoolSrc = fs.readFileSync(path.join(ROOT, 'nethex/mb-lib/pool.js'), 'utf8');
const nethexSearchSrc = fs.readFileSync(path.join(ROOT, 'nethex/mb-lib/search.js'), 'utf8');
const nethexMatrixSrc = fs.readFileSync(path.join(ROOT, 'nethex/mb-lib/episode-matrix.js'), 'utf8');
const nethexUpstreamSrc = fs.readFileSync(path.join(ROOT, 'nethex/mb-lib/upstream.js'), 'utf8');

function namedFunction(src, name) {
  const re = new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const m = re.exec(src);
  assert.ok(m, `Function ${name} not found`);
  const start = m.index;
  let pIdx = src.indexOf('(', start), pDepth = 0;
  for (; pIdx < src.length; pIdx++) {
    if (src[pIdx] === '(') pDepth++;
    else if (src[pIdx] === ')') { pDepth--; if (pDepth === 0) { pIdx++; break; } }
  }
  let i = src.indexOf('{', pIdx);
  let depth = 0, inStr = '', esc = false, inLine = false, inBlock = false;
  for (; i < src.length; i++) {
    const ch = src[i], nx = src[i + 1];
    if (inLine) { if (ch === '\n') inLine = false; continue; }
    if (inBlock) { if (ch === '*' && nx === '/') { inBlock = false; i++; } continue; }
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = '';
      continue;
    }
    if (ch === '/' && nx === '/') { inLine = true; i++; continue; }
    if (ch === '/' && nx === '*') { inBlock = true; i++; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1).replace(/^export\s+/, '');
    }
  }
  throw new Error(`Unbalanced braces for ${name}`);
}

test('436 version sync, nethex ESM manifest, and dead Vercel module cleanup', () => {
  assert.match(pkgJson.version, /^1\.34\.\d+$/);
  assert.ok(Number(pkgJson.version.split('.')[2]) >= 436);
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));

  const nxPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'nethex/package.json'), 'utf8'));
  assert.equal(nxPkg.type, 'module');

  for (const dead of ['details.js', 'links.js', 'subtitles.js', 'trending.js', 'vercel.js']) {
    assert.equal(fs.existsSync(path.join(ROOT, 'nethex/mb-lib', dead)), false, `Dead module ${dead} must be removed`);
  }
  assert.equal(nethexUpstreamSrc.includes('fetchJson'), false, 'Unused fetchJson must be removed from nethex/mb-lib/upstream.js');
  assert.match(nethexServerSrc, /const VERSION = '2\.10\.6';/);
  assert.match(nethexServerSrc, /process\.on\('unhandledRejection'/);
  assert.match(nethexServerSrc, /process\.on\('uncaughtException'/);
  assert.match(nethexServerSrc, /if \(!res\.headersSent\)/);
  assert.match(nethexServerSrc, /onBenchReady\(\(\) =>/);
});

test('436 nethex fetchJsonRotating never bans healthy sibling proxies aborted by a winning hedge', async () => {
  const fnCode = namedFunction(nethexPoolSrc, 'fetchJsonRotating');
  const failed = [];
  const good = [];
  const POOL = ['http://1.1.1.1:8080', 'http://2.2.2.2:8080'];
  const ctx = {
    Date, Map, Set, Promise, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, JSON,
    JOIN: new Map(),
    STICKY: new Map(),
    POOL,
    BAD: new Map(),
    INFLIGHT: new Map(),
    inflight: (px) => ctx.INFLIGHT.get(px) || 0,
    pick: (tried) => POOL.find(p => !tried.has(p)) || null,
    agentFor: (px) => px,
    noteFail: (px, kind) => failed.push([px, kind]),
    noteGood: (px, ms) => good.push([px, ms]),
    undiciFetch: (url, opts) => new Promise((resolve, reject) => {
      if (opts.signal?.aborted) { reject(new Error('AbortError')); return; }
      const onAbort = () => reject(new Error('AbortError'));
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const delay = opts.dispatcher === 'http://1.1.1.1:8080' ? 60 : 15;
      setTimeout(() => {
        opts.signal?.removeEventListener('abort', onAbort);
        if (url.includes('hang')) return; // let timeout fire
        resolve({ ok: true, status: 200, text: async () => '{"ok":1}' });
      }, delay);
    }),
  };
  vm.createContext(ctx);
  vm.runInContext(fnCode, ctx);

  // Proxy 1 starts at 0ms (takes 60ms); Proxy 2 hedges at 10ms (takes 15ms -> wins at ~25ms and aborts Proxy 1).
  const res = await ctx.fetchJsonRotating('https://example.test/fast', {}, { attempts: 2, ms: 500, hedgeMs: 10 });
  assert.equal(res.ok, true);
  assert.equal(res.via, 'http://2.2.2.2:8080');
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(failed, [], 'Aborted losing hedge proxy must NOT be banned as dead');
  assert.equal(good.length, 1);

  // Genuine timeout MUST still record noteFail(px, 'dead')
  const resTimeout = await ctx.fetchJsonRotating('https://example.test/hang', {}, { attempts: 1, ms: 25, hedgeMs: 100 });
  assert.equal(resTimeout.ok, false);
  assert.deepEqual(failed, [['http://1.1.1.1:8080', 'dead']]);

  // Verify boot fast-path & rank preservation in pool.js
  assert.match(nethexPoolSrc, /const rankOf = u => rank\.get\(u\) \?\? STATS\.get\(u\)\?\.lat \?\? 99999;/);
  assert.match(nethexPoolSrc, /async function verifyExit\(u\)/);
  const seedIdx = nethexPoolSrc.indexOf('await runLimited(seedOrdered');
  const srcsAwaitIdx = nethexPoolSrc.indexOf('const txts = await srcsP;');
  assert.ok(seedIdx > 0 && srcsAwaitIdx > seedIdx, 'poolOnce must verify NX_POOL_FILE seeds BEFORE awaiting public SRCS lists');
});

test('436 nethex search & episode-matrix skip wasted round-trips and cache stream matrix for /subtitles/', () => {
  assert.match(nethexSearchSrc, /params\.withSuggestions \? suggest\(q\) : Promise\.resolve\(null\)/, 'search.run must skip unused 10s suggest() call by default');
  assert.equal(nethexSearchSrc.includes('await poolOnce(true)'), false, 'bffSearch must never block user requests on await poolOnce(true)');
  assert.match(nethexSearchSrc, /if \(!hardExpired\)/, 'ensureJwt must refresh near-expiry tokens in background without blocking foreground');

  assert.match(nethexMatrixSrc, /const wantSubs = params\.wantSubs !== false;/);
  assert.match(nethexMatrixSrc, /const matrixStreamCache = new Map\(\);/);
  assert.match(nethexMatrixSrc, /if \(playArr !== null && dlArr !== null\) break;/, 'variantStreams must skip round-2 when both play and download returned HTTP-200 empty arrays');
  assert.match(nethexServerSrc, /runMatrix\(\{ id: item\.detailPath, season, episode, wantSubs: false \}\)/, '/stream/ resolve must skip caption RTTs');
  assert.match(nethexServerSrc, /runMatrix\(\{ id: sub\.item\.detailPath, season, episode, wantSubs: true, subsMaxMs: 4500 \}\)/, '/subtitles/ must enable captions with 4.5s budget');
});

test('436 tmdbGet dedupes concurrent flights without Map, and tmdbToImdb normalizes tmdb:/tmdb prefixes', async () => {
  const tmdbGetCode = namedFunction(serverSrc, 'tmdbGet');
  let calls = 0;
  const ctx1 = {
    Number, Math, Promise, Error, setTimeout, clearTimeout,
    TMDBK: 'k',
    TMDBP: 'https://mirror.example/3',
    pooledGet: async (u) => {
      calls++;
      await new Promise(r => setTimeout(r, 20));
      return JSON.stringify({ url: u, id: 27205 });
    },
  };
  vm.createContext(ctx1);
  vm.runInContext(tmdbGetCode, ctx1);
  const [a, b] = await Promise.all([ctx1.tmdbGet('/movie/27205', 3000), ctx1.tmdbGet('/movie/27205', 3000)]);
  assert.equal(a, b);
  assert.equal(calls, 1, 'Concurrent tmdbGet calls for the same path must share one upstream request');

  const t2iCode = namedFunction(serverSrc, 'tmdbToImdb');
  const seenPaths = [];
  const memo = new Map();
  const ctx2 = {
    String, JSON, Map,
    T2IFLIGHT: new Map(),
    memoGet: (k) => memo.get(k),
    memoSet: (k, v) => memo.set(k, v),
    tmdbGet: async (p) => {
      seenPaths.push(p);
      await new Promise(r => setTimeout(r, 10));
      return JSON.stringify({ imdb_id: 'tt1375666' });
    },
  };
  vm.createContext(ctx2);
  vm.runInContext(t2iCode, ctx2);
  const [i1, i2, i3] = await Promise.all([
    ctx2.tmdbToImdb('tmdb27205', 'movie'),
    ctx2.tmdbToImdb('tmdb:27205', 'movie'),
    ctx2.tmdbToImdb('27205', 'movie'),
  ]);
  assert.equal(i1, 'tt1375666');
  assert.equal(i2, 'tt1375666');
  assert.equal(i3, 'tt1375666');
  assert.deepEqual(seenPaths, ['/movie/27205/external_ids'], 'tmdbToImdb must strip tmdb/tmdb: prefix and dedupe concurrent lookups');
  assert.equal( await ctx2.tmdbToImdb('invalid-id', 'movie'), '');
});

test('436 _relSafeTarget blocks loopback/private SSRF and nexa capDiskFlush never writes truncated invalid JSON', async () => {
  const safeCode = namedFunction(serverSrc, '_relSafeTarget');
  const rctx = { URL, String };
  vm.createContext(rctx);
  vm.runInContext(safeCode, rctx);

  assert.equal(rctx._relSafeTarget('https://cdn.example.com/hls/master.m3u8'), true);
  assert.equal(rctx._relSafeTarget('http://127.0.0.1:9000/_health'), false);
  assert.equal(rctx._relSafeTarget('http://localhost:7000/manifest.json'), false);
  assert.equal(rctx._relSafeTarget('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(rctx._relSafeTarget('http://10.1.2.3/playlist.m3u8'), false);
  assert.equal(rctx._relSafeTarget('http://192.168.1.10/playlist.m3u8'), false);
  assert.equal(rctx._relSafeTarget('http://172.16.5.4/playlist.m3u8'), false);
  assert.equal(rctx._relSafeTarget('http://[::1]:8080/x.m3u8'), false);
  assert.equal(rctx._relSafeTarget('ftp://cdn.example.com/file.mp4'), false);

  // Verify nexa.js capDiskFlush caps size cleanly without slicing JSON mid-string
  const flushCode = namedFunction(nexaSrc, 'capDiskFlush');
  const capCache = new Map();
  const bigChunk = 'x'.repeat(200 * 1024); // 200 KB per entry * 30 = ~6 MB (> 4 MB cap)
  const now = Date.now();
  for (let i = 0; i < 30; i++) {
    capCache.set('k' + i, { at: now - i * 10, val: { url: 'https://cdn.example/' + i, pad: bigChunk } });
  }
  let writtenPayload = '';
  const nctx = {
    _capDiskTmr: null,
    Date, JSON, process: { pid: 12345 },
    CAP_CACHE: capCache,
    CAP_TTL: 3600000,
    CAP_DISK: '/tmp/fake-nexa-cap.json',
    require: (mod) => {
      assert.equal(mod, 'fs');
      return {
        promises: {
          writeFile: async (_p, data) => { writtenPayload = data; },
          rename: async () => {},
          unlink: async () => {},
        },
      };
    },
  };
  vm.createContext(nctx);
  vm.runInContext(flushCode, nctx);
  nctx.capDiskFlush();
  assert.ok(writtenPayload.length > 0 && writtenPayload.length <= 4 * 1024 * 1024 + 64);
  const parsed = JSON.parse(writtenPayload); // Throws if JSON was sliced mid-string!
  const keys = Object.keys(parsed);
  assert.ok(keys.length > 10 && keys.length < 30, `Expected capped entry count, got ${keys.length}`);
  assert.ok(parsed.k0, 'Newest entry k0 must be preserved first');

  // Verify boot & trainer guards in server.js
  const mbSyncBootIdx = serverSrc.indexOf('mbPoolSync(true)');
  const startEmbIdx = serverSrc.indexOf('NEXBASE = await startEmbeddedNx()');
  assert.ok(mbSyncBootIdx > 0 && startEmbIdx > mbSyncBootIdx, 'mbPoolSync(true) must run BEFORE startEmbeddedNx()');
  assert.match(serverSrc, /if \(process\.argv\[2\] === 'selftest'\) return;/, 'selftest must not spawn embedded child or trainers');
  assert.match(namedFunction(serverSrc, 'nxStreams'), /if \(!alive\.length && !shouldRetry\) break;/, 'nxStreams must not triple-hit nethex on clean 200 empty');
});
