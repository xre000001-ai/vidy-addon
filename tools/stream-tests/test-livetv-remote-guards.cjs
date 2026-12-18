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
  // Eporner (18+) proxy routes: catalog + meta + stream + disabled-source guards (ClownTV/JioTV+/Sports removed)
  const calls = [];
  const ctx = {
    console, URL, URLSearchParams, Buffer, Map, Set, Promise, Date, Math, Object, String, Number, Array,
    AbortSignal,
    process: { env: {} },
    DEFAULT_CFG: { ep: 1 },
    RVA: 'test',
    logReq: () => {},
    directGet: async (url, ms) => {
      calls.push({ url, ms });
      if (url.includes('/catalog/')) return JSON.stringify({ metas: [{ id: 'ep:GUadzX6RrsX', name: 'Sample' }] });
      if (url.includes('/meta/')) return JSON.stringify({ meta: { id: 'ep:GUadzX6RrsX', name: 'Sample' } });
      return JSON.stringify({ streams: [{ url: 'https://ep.example/ep-play/master.m3u8?t=abc' }] });
    },
  };
  const epHelpers = cut('const LIVETV_ADDON_DEFAULT =', 'let NEXREMOTE =');
  const epRoutes = cut('    // ── Eporner (18+) catalog + meta + stream', '    // ── catalog (search + genre + skip');
  vm.createContext(ctx);
  vm.runInContext(
    epHelpers + '\nasync function runRoute(req, p, cfg) { let resolveOut; const done = new Promise(r => { resolveOut = r; }); const res = {}; const sendJson = (_r, st, obj) => { const v = { st, obj }; resolveOut(v); return v; }; let m;\nawait (async () => {\n' +
    epRoutes + '\n})();\nreturn done; }\nglobalThis.runRoute = runRoute;',
    ctx
  );

  const clientReq = { url: '/catalog/movie/eporner.json', headers: { host: '293c2a7d7dd6-phoenix.baby-beamup.club' } };
  const catOut = await ctx.runRoute(clientReq, '/catalog/movie/eporner.json', { ...ctx.DEFAULT_CFG });
  assert.equal(catOut.st, 200);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes('/catalog/movie/eporner.json'));

  const metaOut = await ctx.runRoute({ url: '/meta/movie/ep%3AGUadzX6RrsX.json', headers: clientReq.headers }, '/meta/movie/ep%3AGUadzX6RrsX.json', { ...ctx.DEFAULT_CFG });
  assert.equal(metaOut.st, 200);
  assert.equal(calls.length, 2);

  const strOut = await ctx.runRoute({ url: '/stream/movie/ep%3AGUadzX6RrsX.json', headers: clientReq.headers }, '/stream/movie/ep%3AGUadzX6RrsX.json', { ...ctx.DEFAULT_CFG });
  assert.equal(strOut.st, 200);
  assert.equal(calls.length, 3);

  // Disabled Eporner skips remote addon call cleanly
  const offOut = await ctx.runRoute(clientReq, '/catalog/movie/eporner.json', { ep: 0 });
  assert.equal(offOut.st, 200);
  assert.strictEqual(JSON.stringify(offOut.obj), JSON.stringify({ metas: [] }));
  assert.equal(calls.length, 3);

  console.log('Eporner remote route & guard tests passed');
})();
