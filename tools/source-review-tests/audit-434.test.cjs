'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { namedFunction } = require('./extract.cjs');

const root = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('434 rtReplay recomputes Content-Length after gwStamp and stamps leader + follower independently', () => {
  const fnCode = namedFunction(serverSrc, 'rtReplay');
  const stampCalls = [];
  const ctx = {
    Buffer,
    Object,
    String,
    gwStamp(str, origin) {
      stampCalls.push(origin);
      if (!origin) return str;
      return str.replace('"/dh/abc12345/p.m3u8"', '"' + origin + '/t/expanded_token_payload_1234567890/x.m3u8"');
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fnCode, ctx);

  const initialBody = JSON.stringify({ streams: [{ url: '/dh/abc12345/p.m3u8' }] });
  const cap = {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(initialBody)) },
    chunks: [Buffer.from(initialBody)],
  };

  let outCode = 0, outHdrs = null, outBody = null;
  const mockRes = {
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs) { outCode = code; outHdrs = hdrs; },
    end(b) { outBody = Buffer.isBuffer(b) ? b : Buffer.from(String(b || '')); this.writableEnded = true; },
  };

  ctx.rtReplay(mockRes, cap, 'https://addon.example');
  assert.equal(outCode, 200);
  assert.equal(outHdrs['Content-Length'], undefined, 'stale capitalized Content-Length must be removed');
  assert.equal(outHdrs['content-length'], String(outBody.length), 'content-length must match stamped body byte length');
  assert.ok(outBody.length > Buffer.byteLength(initialBody), 'stamped body grew as expected');
  assert.doesNotThrow(() => JSON.parse(outBody.toString('utf8')), 'replayed JSON must not be truncated');
  assert.match(serverSrc, /rtReplay\(realRes,\s*cp,\s*_ldrOrigin\)/);
});

test('434 GW_PRE stamps /dh/, /mmhub/, /m4p/, and /bfx/ relay routes into per-user /t/ tokens', () => {
  const gwMatch = serverSrc.match(/const GW_PRE = \[[^\]]+\];/);
  assert.ok(gwMatch, 'GW_PRE declaration must exist');
  for (const pre of ["'/dh/'", "'/mmhub/'", "'/m4p/'", "'/bfx/'"]) {
    assert.ok(gwMatch[0].includes(pre), 'GW_PRE must include ' + pre);
  }
  const gwMintCode = namedFunction(serverSrc, 'gwMint');
  const gwGetCode = namedFunction(serverSrc, 'gwGet');
  const gwRewriteCode = namedFunction(serverSrc, 'gwRewriteBody');
  const ctx = {
    Buffer, Date, Map, Number, String, JSON, Math, require,
    GW_ON: true, GW_TTL: 3600e3, GW_MAX: 100, GW: new Map(),
    GW_KEY: Buffer.alloc(32, 7),
    gdWarm() {}, gdWarmGeo() {},
  };
  vm.createContext(ctx);
  vm.runInContext(gwMatch[0] + '\n' + gwMintCode + '\n' + gwGetCode + '\n' + gwRewriteCode, ctx);

  const origin = 'https://vidy.example';
  const input = JSON.stringify({
    streams: [
      { url: origin + '/dh/dGVzdC1kaC11cmw=/p.m3u8' },
      { url: origin + '/mmhub/dGVzdC1tbWh1Yg==/v.mp4' },
      { url: origin + '/m4p/dGVzdC1tNHAtdXJs/v.mkv' },
      { url: origin + '/bfx/dGVzdC1iZngtdXJs/v.mkv' },
    ],
  });
  const out = JSON.parse(ctx.gwRewriteBody(input, origin));
  for (const s of out.streams) {
    assert.match(s.url, /^https:\/\/vidy\.example\/t\/[A-Za-z0-9_~-]+\/(?:x\.m3u8|v\.mp4|v\.mkv)$/);
  }
});

test('434 stream routes pass 4-arg withDeadline signature, request origin to vspStreams, mlbdOn in needTmdb, and fastNmP to nexPFor', () => {
  const routeStart = serverSrc.indexOf('// ── tmdb-নেটিভ-আইডি-স্ট্রিম');
  const subStart = serverSrc.indexOf('// ── subtitles-রিসোর্স', routeStart);
  assert.ok(routeStart > 0 && subStart > routeStart);
  const slice = serverSrc.slice(routeStart, subStart);

  assert.ok(!slice.includes(', undefined, (cfg && (cfg.__bg || cfg.__slow))'), 'no stream route should pass undefined as withDeadline tag');
  const okDeadlines = slice.match(/,\s*p,\s*\(cfg && \(cfg\.__bg \|\| cfg\.__slow\)\)\s*\?\s*0\s*:\s*Number\(process\.env\.SDLGRACE \|\| 100\)\)\.then\(/g) || [];
  assert.equal(okDeadlines.length, 5, 'all 5 movie/series stream routes must pass (pr, ms, p, grace) to withDeadline');

  const vspOriginCalls = slice.match(/vspStreams\([^\n]*originOf\(req\)\)/g) || [];
  assert.equal(vspOriginCalls.length, 5, 'all 5 stream routes must pass originOf(req) to vspStreams');

  const needTmdbMatches = slice.match(/const needTmdb = [^\n]+;/g) || [];
  assert.equal(needTmdbMatches.length, 3, 'all 3 IMDb stream routes define needTmdb');
  for (const line of needTmdbMatches) {
    assert.ok(line.includes('mlbdOn(cfg)'), 'IMDb route needTmdb must include mlbdOn(cfg): ' + line);
  }

  const imdbNexCalls = slice.match(/nexPFor\(['"](?:movie|series)['"],\s*m\[1\],[^\n]+fastNmP\)/g) || [];
  assert.equal(imdbNexCalls.length, 3, 'all 3 IMDb stream routes must pass fastNmP to nexPFor');
});

test('434 vspStreams prefers caller origin over VSP_PUB and /vsp/ relay is not gated off when VSP_PUB is empty', async () => {
  assert.ok(!serverSrc.includes("if (VSP_PUB && p.indexOf('/vsp/') === 0)"), '/vsp/ relay must work even before VSP_PUB is set');
  assert.ok(serverSrc.includes("if (p.indexOf('/vsp/') === 0) return void vspRelay(req, res, p);"));

  const fnCode = namedFunction(serverSrc, 'vspStreams');
  const toks = new Map();
  const ctx = {
    VSP_ON: true,
    VSP_PUB: '',
    NOCACHE: false,
    DBG: false,
    VSP_TOKS: toks,
    VSP_MEMO: new Map(),
    Date, Array, Number, String, Math,
    vspMint(key) { toks.set('tok1', { key }); return 'tok1'; },
    async vspChain() { return { urls: ['https://cdn.example/master.m3u8'], fileName: 'Movie.2025.1080p.mkv', apiToken: 't' }; },
    async nameForTmdb() { return 'Sample Movie'; },
  };
  vm.createContext(ctx);
  vm.runInContext(fnCode, ctx);

  const cards = await ctx.vspStreams(27205, 'movie', 0, 0, [], 'https://custom-host.example/');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].url, 'https://custom-host.example/vsp/t/tok1.m3u8');
});

test('434 mmVidrift checks VR_PAGE cache before network/curl and mmvidrift.cjs handles brackets inside strings', async () => {
  const fnCode = namedFunction(serverSrc, 'mmVidrift');
  let networkTouches = 0;
  const cachedHtml = '<script>const orionStreams = [{"url":"https://cdn.example/master.m3u8","quality":"1080p","type":"hls"}];</script>';
  const vrPage = new Map([['27205|m', { ts: Date.now(), html: cachedHtml }]]);
  const ctx = {
    VR_BASE: 'https://vidrift.example',
    VR_REF: 'https://vidrift.example/',
    VR_CF_UNTIL: 0,
    UA: 'TestUA',
    VR_ST: { page: 0, cache: 0, ok: 0, err: 0 },
    VR_PAGE: vrPage,
    Date, Math, String, Promise, Error, AbortSignal, parseInt,
    mlsCurl() { networkTouches++; return Promise.reject(new Error('should-not-run')); },
    fetch() { networkTouches++; return Promise.reject(new Error('should-not-run')); },
    mmRacePool() { networkTouches++; return Promise.reject(new Error('should-not-run')); },
    racePool() { networkTouches++; return Promise.reject(new Error('should-not-run')); },
    MM_VIDRIFT: require('../vidy-runtime/mmvidrift.cjs'),
  };
  vm.createContext(ctx);
  vm.runInContext(fnCode, ctx);
  await ctx.mmVidrift(27205, false, 0, 0, 5000).catch(() => []);
  assert.equal(networkTouches, 0, 'VR_PAGE cache hit must not spawn mlsCurl or proxy races');
  assert.equal(ctx.VR_ST.cache, 1);

  const { orionStreams, cardsFromStreams } = require('../vidy-runtime/mmvidrift.cjs');
  const bracketInStrHtml = `
    <script>
      window.__DATA__ = {"orionStreams":[
        {"name":"Orion | Director's Cut [1080p] · Original","url":"/api/hls/stream.m3u8","rungs":[{"height":1080}]}
      ]};
    </script>`;
  const streams = orionStreams(bracketInStrHtml);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, '/api/hls/stream.m3u8');
  const cards = cardsFromStreams(streams, 'https://vidrift.example', 720);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].lang, 'English');
});

test('434 nexa-browser.js loads cleanly without ReferenceError and nexa/nexa-cap invariants hold', () => {
  assert.doesNotThrow(() => require('../../nexa-browser.js'));
  const nbSrc = fs.readFileSync(path.join(root, 'nexa-browser.js'), 'utf8');
  assert.ok(nbSrc.indexOf("const fs = require('fs');") < nbSrc.indexOf('process.env.LD_LIBRARY_PATH'));

  const nexaSrc = fs.readFileSync(path.join(root, 'nexa.js'), 'utf8');
  assert.match(nexaSrc, /\blet NEX_MARK\s*=\s*0;/, 'NEX_MARK must be declared in nexa.js');
  assert.match(nexaSrc, /\bWK_WAIT\s*=\s*new Map\(\)/, 'WK_WAIT must be a rid-keyed Map');
  assert.ok(!nexaSrc.includes('let chunks = [extra]'), 'nexa.js pxReq must not prepend extra TLS bytes into HTTP chunks');

  const capSrc = fs.readFileSync(path.join(root, 'nexa-cap.js'), 'utf8');
  assert.match(capSrc, /\bconst absUri\s*=/, 'nexa-cap.js must resolve relative HLS URIs via absUri');
  assert.match(capSrc, /out\.rid\s*=\s*rid/, 'nexa-cap.js --serve must echo rid');
});

test('434 nethex search resolveNuxt guards cyclic payloads and pool fetchJsonRotating handles !px without stalling', () => {
  const searchSrc = fs.readFileSync(path.join(root, 'nethex/mb-lib/search.js'), 'utf8');
  assert.match(searchSrc, /let jwtInflight = null;/, 'ensureJwt must have single-flight jwtInflight');
  const resolveCode = namedFunction(searchSrc, 'resolveNuxt');
  const ctx = { Array, Object, Set };
  vm.createContext(ctx);
  vm.runInContext(resolveCode, ctx);

  const cyclic = [1, 0];
  assert.doesNotThrow(() => ctx.resolveNuxt(cyclic, 0), 'cyclic Nuxt payload must not overflow call stack');

  const poolSrc = fs.readFileSync(path.join(root, 'nethex/mb-lib/pool.js'), 'utf8');
  assert.match(poolSrc, /if \(!px\) \{ done\+\+; maybeAllDone\(\); if \(!settled2\) kickNext\(\); return undefined; \}/);
});

test('434 MLBD & GDFlix mirror allowlists, Movies4u #vc fragment handling, Deadtoons .7z/.pw, and unique subtitle IDs', () => {
  const xcloud = require('../mlbd-index/xcloud.cjs');
  // XOR "/go/abcd1234" with key "deadbeef"
  const key = 'deadbeef';
  const plain = Buffer.from('/go/abcd1234', 'utf8');
  const enc = Buffer.from(plain.map((x, i) => x ^ key.charCodeAt(i % key.length))).toString('base64url');
  const html = `<script>var K = "${key}";</script><a data-host="xcloud" data-g="${enc}">XCloud</a>`;

  assert.deepEqual(xcloud.goInfo(html, 'https://movielinkbd.fun/movies/inception/'), { url: 'https://movielinkbd.fun/go/abcd1234', key });
  assert.deepEqual(xcloud.goInfo(html, 'https://movielinkbd.li/movies/inception/'), { url: 'https://movielinkbd.li/go/abcd1234', key });
  assert.equal(xcloud.goInfo(html, 'https://evil.example/movies/inception/'), null);
  assert.equal(xcloud.movieIdentity('MovieLinkBD.fun - Inception 2010 1080p'), 'inception');

  const ocSrc = fs.readFileSync(path.join(root, 'tools/mlbd-index/oneclick_direct.cjs'), 'utf8');
  assert.match(ocSrc, /MovieLinkBD\\\.\[a-z\]\{2,8\}/);

  const riSrc = fs.readFileSync(path.join(root, 'tools/mls-index-lab/runtime_index.js'), 'utf8');
  assert.match(riSrc, /ddff\?lix/);
  assert.match(serverSrc, /\(\?:\^\|\\\.\)\(\?:gdflix\|ddff\?lix\|gdlink\)\\\.\[a-z0-9\.-\]\+\$/i);

  assert.match(serverSrc, /replace\(\/#vc\[A-Za-z0-9-\]\+\$\/, ''\)/);
  assert.equal(serverSrc.split('/^\\/m4d\\/([A-Za-z0-9_=-]+)/').length - 1, 2, 'both _ckB and key2 /m4d/ regexes must allow =');

  const dtProof = namedFunction(serverSrc, 'dtFileProof');
  assert.match(dtProof, /pixeldrain\\\.\(\?:dev\|com\|net\|pw\)/);
  assert.match(dtProof, /zip\|rar\|7z/);
  assert.match(serverSrc, /DT_IDX\.legacy && DT_IDX\.legacy\.ts \|\| 0/);

  assert.match(serverSrc, /canon\.map\(\(x,\s*idx\)\s*=>\s*\(\{\s*id:\s*x\.id\s*\|\|\s*\('mb-'\s*\+\s*idx\s*\+\s*'-'\s*\+\s*x\.lang\)/);
});

test('434 config.html summary() avoids off-by-two on 3+ languages and counts()/applyTuneFilter include server exclusions', () => {
  const cfgHtml = fs.readFileSync(path.join(root, 'config.html'), 'utf8');
  assert.ok(!cfgHtml.includes("?'+'+ll.length"), 'config.html summary() must not display raw ll.length');
  assert.ok(cfgHtml.includes("?'+'+(ll.length-2)"), 'config.html summary() must use ll.length-2');
  assert.ok(cfgHtml.includes("c.id==='tune-rt'&&st.rtsrv.length>0"), 'config.html must track rtsrv exclusions in filter state');
  assert.ok(cfgHtml.includes("c.id==='tune-cj'&&st.cjsrv.length>0"), 'config.html must track cjsrv exclusions in filter state');
});
