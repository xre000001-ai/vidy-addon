'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const delay = (ms, val) => new Promise(r => setTimeout(() => r(val), ms));

function loadWithSources(env = {}) {
  const a = src.indexOf('async function withSources(');
  const b = src.indexOf('// ---------- sources ----------', a);
  assert(a >= 0 && b > a, 'withSources section must exist');
  const SRC_CAP_DEF = {
    ott: 12000, tw: 12000, rt: 12000, az: 12000, hm: 12000, hd: 12000, vsp: 12000,
    nx: 12000, m4u: 12000, sky: 12000, mm: 12000, mlb: 12000, mls: 12000, dt: 12000,
    nex: 12000, tx: 12000, lx: 12000, cj: 12000
  };
  const ctx = {
    console,
    process: { env: { ...env } },
    Promise, Map, Set, Object, Number, Date, Math, String, Array,
    setTimeout, setInterval, clearTimeout, clearInterval,
    DBG: false,
    SDL_MS: env.SDL ? Number(env.SDL) : 11400,
    NXDEADLINE: 22000,
    VRC_TTL: 0,
    SRC_CAP_DEF,
    SRC_STATS: new Map(),
    srcCapFor: (k, base) => base,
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
    remoteNxKey: c => (c && c._nxSrc) || 'p4u',
    remoteTxKey: c => (c && c._txSrc) || 'vr',
    remoteLxKey: c => (c && c._lxSrc) || 'cn',
    hmForegroundWindow: () => Number(env.HM_WIN || 420),
    ddlForegroundWindow: () => Number(env.DDL_WIN || 440),
  };
  vm.runInNewContext(src.slice(a, b) + ';globalThis.run=withSources;', ctx);
  return ctx.run;
}

(async () => {
  // 1. Default production window invariants: 10.85s foreground harvest inside 11.4s/11.5s SDL
  assert(src.includes('const SDL_MS = Number(process.env.SDL || 11400)'));
  assert(src.includes('Number(process.env.REMOTE_TMO_MS || 9600)'));
  assert(src.includes('Number(process.env.NEXA_ADDON_TMO || 10500)'));
  assert(src.includes('Number(process.env.TEXA_ADDON_TMO || 10500)'));
  assert(src.includes('Number(process.env.LEXA_ADDON_TMO || 10500)'));
  assert(src.includes('Number(process.env.MLS_RETURN_MS || 10250)'));
  assert(src.includes('Number(process.env.MLBDB || 10100)'));
  assert(src.includes('Number(process.env.PXRACE_MAX || 24)'));/* v483 */

  // 2. Scaled production-default simulation (SDL=1000 => _fgCut=450, without setting SCUT!):
  //    All 29 sources across Vidy + 18 source groups deliver 100% of their cards on tap-1.
  {
    const run = loadWithSources({ SDL: '1000', FGCUT: '450', VSCAP: '430', NXW: '430', VPICK: '400', VFLOOR: '10', SPAT: '15', HM_WIN: '430', DDL_WIN: '430' });
    const childNex = ['p4u', 'nm', 'vn', 'ap', 'ra', 'ak'].map(k => ({ url: 'https://cdn.example/' + k, _nxSrc: k, quality: '1080' }));
    const childTx = ['bb', 'kh', 'as', 'mr', 'mdk', 'fj', 'kd'].map(k => ({ url: 'https://cdn.example/' + k, _txSrc: k, quality: '1080' }));
    const childLx = ['cn', 'vg', 'fl'].map(k => ({ url: 'https://cdn.example/' + k, _lxSrc: k, quality: '1080' }));
    const keys = ['nx', 'tw', 'rt', 'mm', 'm4u', 'sky', 'hm', 'hd', 'mlb', 'mls', 'dt', 'vl', 'az', 'nex', 'tx', 'lx', 'cj'];
    const srcs = keys.map((key, idx) => {
      const ms = 60 + (idx % 6) * 45; // 60..285ms (represents 2s..9.8s inside 11.5s)
      const payload = key === 'nex' ? childNex : key === 'tx' ? childTx : key === 'lx' ? childLx : [
        { url: 'https://cdn.example/' + key + '-1080', quality: '1080' },
        { url: 'https://cdn.example/' + key + '-2160', quality: '2160' },
      ];
      return { key, p: delay(ms, payload) };
    });
    const t0 = Date.now();
    const out = await run(delay(180, [{ url: 'https://cdn.example/vidy-miami', quality: '1080' }, { url: 'https://cdn.example/vidy-boise', quality: '1080' }]), srcs, {}, t0, '/stream/movie/tt1375666.json', delay(40, true));
    const elapsed = Date.now() - t0;
    const urls = new Set(Array.from(out, c => c.url));
    assert(urls.has('https://cdn.example/vidy-miami') && urls.has('https://cdn.example/vidy-boise'), 'Vidy servers must be present on tap-1');
    for (const k of ['nx', 'tw', 'rt', 'mm', 'm4u', 'sky', 'hm', 'hd', 'mlb', 'mls', 'dt', 'vl', 'az', 'cj']) {
      assert(urls.has('https://cdn.example/' + k + '-1080'), 'Missing 1080 stream on tap-1 for ' + k);
      assert(urls.has('https://cdn.example/' + k + '-2160'), 'Missing 2160 stream on tap-1 for ' + k);
    }
    for (const k of ['p4u', 'nm', 'vn', 'ap', 'ra', 'ak', 'bb', 'kh', 'as', 'mr', 'mdk', 'fj', 'kd', 'cn', 'vg', 'fl']) {
      assert(urls.has('https://cdn.example/' + k), 'Missing remote child source on tap-1 for ' + k);
    }
    assert.equal(urls.size, 2 + 14 * 2 + 16, 'All sources must return all their streams on tap-1');
    assert(elapsed < 440, 'When all 29 sources finish early, scheduler must return immediately without idling to cutoff');
  }

  // 3. Even if one source hangs forever, tap-1 still returns every other source cleanly inside the ceiling.
  {
    const run = loadWithSources({ SDL: '1000', FGCUT: '320', VSCAP: '300', NXW: '300', VPICK: '250', VFLOOR: '10', SPAT: '15' });
    const t0 = Date.now();
    const out = await run(
      delay(40, [{ url: 'https://cdn.example/vidy' }]),
      [
        { key: 'mls', p: delay(180, [{ url: 'https://cdn.example/mls' }]) },
        { key: 'nex', p: delay(210, [{ url: 'https://cdn.example/p4u', _nxSrc: 'p4u' }]) },
        { key: 'rt', p: new Promise(() => {}) },
      ],
      {},
      t0,
      '/stream/movie/tt1375666.json',
      null
    );
    const elapsed = Date.now() - t0;
    assert.deepEqual(Array.from(out, c => c.url), ['https://cdn.example/vidy', 'https://cdn.example/mls', 'https://cdn.example/p4u']);
    assert(elapsed >= 280 && elapsed < 520, 'Hung source must be bounded strictly inside ceiling: elapsed=' + elapsed);
  }

  // 4. Hedged tmdbGet falls over to TMDBP mirror without waiting for primary timeout.
  {
    const a = src.indexOf('function tmdbGet(');
    const b = src.indexOf('const CINEMETA =', a);
    assert(a >= 0 && b > a);
    const calls = [];
    const ctx = {
      Number, Math, Promise, Error, setTimeout, clearTimeout,
      TMDBK: 'k',
      TMDBP: 'https://mirror.example/3',
      pooledGet: (u) => {
        calls.push(u);
        if (u.startsWith('https://api.themoviedb.org/')) return new Promise(() => {}); // hung primary
        return delay(25, '{"id":27205}');
      },
    };
    vm.runInNewContext(src.slice(a, b) + ';globalThis.tmdbGet=tmdbGet;', ctx);
    const t0 = Date.now();
    const body = await ctx.tmdbGet('/movie/27205', 1500);
    const elapsed = Date.now() - t0;
    assert.equal(JSON.parse(body).id, 27205);
    assert(elapsed < 950, 'Hedged tmdbGet must recover via mirror in <1s when primary stalls, got ' + elapsed + 'ms');
    assert.equal(calls.length, 2);
  }

  console.log('first-tap 11.5s completeness across all 29 sources verified');
})().catch(e => {
  console.error(e);
  process.exit(1);
});
