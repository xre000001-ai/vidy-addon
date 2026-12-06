'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
function cut(a, b) {
  const i = src.indexOf(a), j = src.indexOf(b, i);
  assert(i >= 0 && j > i, 'Missing slice: ' + a);
  return src.slice(i, j);
}

(async () => {
  // 1. Live TV & Sports proxy routes: Auto-Timezone client IP resolution + disabled-source guards
  const calls = [];
  const ctx = {
    console, URL, URLSearchParams, Buffer, Map, Set, Promise, Date, Math, Object, String, Number, Array,
    AbortSignal,
    process: { env: {} },
    DEFAULT_CFG: { ltv: 1, jtv: 0, spt: 1, ltvcl: 0, jtvcl: 0, ltvc: [], jtvc: [], sptz: '' },
    RVA: 'test',
    logReq: () => {},
    fetch: async u => {
      assert(String(u).includes('103.108.140.25'), 'must lookup client IP from incoming request headers');
      return { ok: true, json: async () => ({ success: true, timezone: { id: 'Asia/Dhaka' } }) };
    },
    directGet: async (url, ms) => {
      calls.push({ url, ms });
      if (url.includes('/catalog/')) return JSON.stringify({ metas: [{ id: 'spt:1', name: 'Match' }] });
      if (url.includes('/meta/')) return JSON.stringify({ meta: { id: 'spt:1', name: 'Match' } });
      return JSON.stringify({ streams: [{ url: 'https://live.example/master.m3u8' }] });
    },
  };
  const ltvHelpers = cut('const LIVETV_ADDON_DEFAULT =', 'let NEXREMOTE =');
  const ltvRoutes = cut('    // ── Live TV & Sports proxy routes', '    // ── catalog (search + genre + skip');
  vm.createContext(ctx);
  vm.runInContext(
    ltvHelpers + '\nasync function runRoute(req, p, cfg) { let resolveOut; const done = new Promise(r => { resolveOut = r; }); const res = {}; const sendJson = (_r, st, obj) => { const v = { st, obj }; resolveOut(v); return v; }; let m;\nawait (async () => {\n' +
    ltvRoutes + '\n})();\nreturn done; }\nglobalThis.runRoute = runRoute;',
    ctx
  );

  // Auto-timezone forwards client-resolved Asia/Dhaka on sports catalog & meta
  const clientReq = { url: '/catalog/tv/sports-all.json', headers: { host: '293c2a7d7dd6-phoenix.baby-beamup.club', 'cf-connecting-ip': '103.108.140.25' } };
  const catOut = await ctx.runRoute(clientReq, '/catalog/tv/sports-all.json', { ...ctx.DEFAULT_CFG });
  assert.equal(catOut.st, 200);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).searchParams.get('tz'), 'Asia/Dhaka');

  const metaOut = await ctx.runRoute({ url: '/meta/tv/spt%3A1.json', headers: clientReq.headers }, '/meta/tv/spt%3A1.json', { ...ctx.DEFAULT_CFG });
  assert.equal(metaOut.st, 200);
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1].url).searchParams.get('tz'), 'Asia/Dhaka');

  // Disabled JioTV+ (default jtv=0), Sports (spt=0), and ClownTV (ltv=0) block /meta/tv/ and /stream/tv/ without upstream calls
  const plain = v => JSON.parse(JSON.stringify(v));
  const beforeCalls = calls.length;
  assert.deepEqual(plain((await ctx.runRoute({ url: '/meta/tv/jtv%3Astar.json', headers: {} }, '/meta/tv/jtv%3Astar.json', { ...ctx.DEFAULT_CFG, jtv: 0 })).obj), { meta: null });
  assert.deepEqual(plain((await ctx.runRoute({ url: '/stream/tv/jtv%3Astar.json', headers: {} }, '/stream/tv/jtv%3Astar.json', { ...ctx.DEFAULT_CFG, jtv: 0 })).obj), { streams: [] });
  assert.deepEqual(plain((await ctx.runRoute({ url: '/meta/tv/spt%3A1.json', headers: {} }, '/meta/tv/spt%3A1.json', { ...ctx.DEFAULT_CFG, spt: 0 })).obj), { meta: null });
  assert.deepEqual(plain((await ctx.runRoute({ url: '/stream/tv/spt%3A1.json', headers: {} }, '/stream/tv/spt%3A1.json', { ...ctx.DEFAULT_CFG, spt: 0 })).obj), { streams: [] });
  assert.deepEqual(plain((await ctx.runRoute({ url: '/meta/tv/ltv%3Abtv.json', headers: {} }, '/meta/tv/ltv%3Abtv.json', { ...ctx.DEFAULT_CFG, ltv: 0 })).obj), { meta: null });
  assert.deepEqual(plain((await ctx.runRoute({ url: '/stream/tv/ltv%3Abtv.json', headers: {} }, '/stream/tv/ltv%3Abtv.json', { ...ctx.DEFAULT_CFG, ltv: 0 })).obj), { streams: [] });
  assert.equal(calls.length, beforeCalls, 'disabled TV/Sports sources must not call upstream');

  // 2. Texa bingeGroup + stripCards + relWrapBody preservation
  const c2 = {
    console, URL, Buffer, Map, Set, Promise, Date, Math, Object, String, Number, Array,
    process: { env: {} },
    DEFAULT_CFG: { bb: 1, kh: 1, as: 1, mr: 1, sub: 1 },
    REL_ON: true,
    RELVU: require('node:crypto'),
    REL_HOSTS_MP4: /aoneroom/i,
    isPresigned: () => false,
    directGet: async () => JSON.stringify({
      streams: [{
        _src: '4kHdHub',
        _srv: 'PixelDrain',
        _lang: 'Hindi / English',
        name: '▥ 2160 ▥',
        title: '⧉ Example | 2024 |\n ⌘ 4kHdHub ⌗ Dual • PixelDrain',
        url: 'https://cdn.example/Example.2160p.mkv?sig=exact',
        subtitles: [{ url: 'https://subs.example/bn.vtt', lang: 'Bengali (Forced)', label: 'Bangla' }],
        behaviorHints: { notWebReady: false, bingeGroup: 'texa-4khdhub-2160p-PixelDrain', proxyHeaders: { request: { 'User-Agent': 'test-ua' } } },
      }],
    }),
  };
  vm.createContext(c2);
  vm.runInContext(
    cut('const NEXA_REMOTE_SOURCES =', 'const DEFAULT_CFG =') + '\n' +
    cut('const stripCards =', '// ---------- v1.15.52:') + '\n' +
    cut('const TEXA_ADDON_DEFAULT =', 'const LEXA_ADDON_DEFAULT =') + '\n' +
    require('../source-review-tests/extract.cjs').namedFunction(src, 'relWrapBody') + '\n' +
    'Object.assign(globalThis, { texaAddonStreams, stripCards, relWrapBody });',
    c2
  );
  const txCards = await c2.texaAddonStreams({ headers: { host: '293c2a7d7dd6-phoenix.baby-beamup.club' } }, c2.DEFAULT_CFG, 'movie', 'tmdb:123', 0, 0);
  assert.equal(txCards.length, 1);
  assert.equal(txCards[0].bingeGroup, 'kh|4khdhub-2160p-PixelDrain');
  assert.equal(txCards[0]._lang, 'Hindi / English');

  const cjNative = {
    name: '▥ 1080 ▥',
    title: '⧉ Example | 2024 |\n ⌘ CineJoy ⌗ English • Nebula',
    url: 'https://cdn.example/playlist.m3u8?token=abc',
    bingeGroup: 'cj|nebula',
    subtitles: [{ id: 'cj-0', url: 'https://subs.example/en.vtt', lang: 'eng' }],
  };
  const stripped = c2.stripCards([txCards[0], cjNative], { sub: 1 });
  assert.equal(stripped[0].subtitles[0].lang, 'bn', 'remote addon subtitle normalized to 2-letter code');
  assert.equal(stripped[1].subtitles[0].lang, 'eng', 'CineJoy native ISO-639-2 subtitle preserved untouched');
  assert.equal(stripped[1].subtitles[0].title, undefined, 'CineJoy subtitle object not mutated');

  const wrappedJson = c2.relWrapBody(JSON.stringify({
    streams: [
      { url: 'https://cdn.example/kh.m3u8', bingeGroup: 'kh|4khdhub-2160p-PixelDrain' },
      { url: 'https://cdn.example/vg.m3u8', bingeGroup: 'vg|123::m' },
      { url: 'https://cdn.example/p4u.m3u8', bingeGroup: 'p4u|1080|multi' },
      { url: 'https://cdn.example/cj.m3u8', bingeGroup: 'cj|nebula' },
    ],
  }), 'https://addon.example');
  const wrapped = JSON.parse(wrappedJson).streams;
  assert.equal(wrapped[0].url, 'https://cdn.example/kh.m3u8');
  assert.equal(wrapped[1].url, 'https://cdn.example/vg.m3u8');
  assert.equal(wrapped[2].url, 'https://cdn.example/p4u.m3u8');
  assert.equal(wrapped[3].url, 'https://cdn.example/cj.m3u8');

  console.log('Live TV auto-timezone, disabled-source guards, Texa bingeGroup, subtitle preservation, and remote relay bypass passed');
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
