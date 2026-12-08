// v1.34.442 — first-tap 11.5s stability (wall margin, SLOW+=mm/cj) + mm catalog-miss ≠
// CF blackout (MM_EMPTY, 90s cool, bench reset under traffic) + Vidy-style candidate power
// for mm/cj (proven-pool candidateSource, refill seeded-first, mmAddCandidates proven feed)
// + CineJoy TMDB metadata fallback. Anchors + VM behaviour.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const serverSrc = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
const cjSrc = fs.readFileSync(path.join(__dirname, '../../tools/vidy-runtime/cinejoy.cjs'), 'utf8');

test('442 version pin', () => {
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
});

test('442 wall margin: all 5 fg routes use SDL_MS-250 + grace 150; bg/slow shapes untouched', () => {
  const routeStart = serverSrc.indexOf('// ── tmdb-নেটিভ-আইডি-স্ট্রিম');
  const subStart = serverSrc.indexOf('// ── subtitles-রিসোর্স', routeStart);
  assert.ok(routeStart > 0 && subStart > routeStart, 'fg route slice found');
  const slice = serverSrc.slice(routeStart, subStart);
  const tightened = slice.match(/: SDL_MS - 450, p, \(cfg && \(cfg\.__bg \|\| cfg\.__slow\)\) \? 0 : Number\(process\.env\.SDLGRACE \|\| 150\)\)\.then\(/g) || [];
  assert.equal(tightened.length, 5, 'all 5 foreground routes carry the tightened wall (deadline+grace+post < 11.5s)');
  assert.ok(!/: SDL_MS, p, /.test(slice), 'no route keeps the old un-margined deadline');
  assert.ok(!serverSrc.includes('SDLGRACE || 100'), 'no grace-100 call site left');
  assert.equal((slice.match(/Number\(process\.env\.SDLBG \|\| 11500\)/g) || []).length, 5, 'bg window (11500) unchanged');
  assert.equal((slice.match(/Number\(process\.env\.SDLSLOW \|\| 26000\)/g) || []).length, 5, 'slow-harvest window (26000) unchanged');
});

test('442 SLOW retry list covers mm and cj', () => {
  const m = serverSrc.match(/const SLOW = \[([^\]]+)\]/);
  assert.ok(m, 'SLOW list exists');
  const list = m[1].split(',').map(s => s.trim().replace(/'/g, ''));
  for (const k of ['rt', 'mlb', 'mls', 'hm', 'vsp', 'mm', 'cj']) assert.ok(list.includes(k), k + ' in SLOW');
  // v1.34.446 extends the same list with hd (superset assertion keeps 442's contract)
});

test('442 mm catalog miss: MM_EMPTY marker, no blackout advance, cool 90s not 300s', () => {
  assert.ok(serverSrc.includes("const MM_EMPTY = '\\u0000mm-empty\\u0000';"), 'catalog-miss marker exists');
  const idx = serverSrc.indexOf('if (jtxt === MM_EMPTY) {');
  assert.ok(idx > 0, 'mmVidbolt classifies catalog miss separately');
  const branch = serverSrc.slice(idx, serverSrc.indexOf('if (!jtxt) {', idx));
  assert.ok(!branch.includes('MM_VB_CF_FAILS'), 'catalog miss must not advance the CF blackout counter');
  assert.ok(branch.includes('MM_TILE'), 'catalog miss still emits the remembered master');
  assert.ok(serverSrc.includes('MM_VB_CF_UNTIL = Date.now() + 90000;'), 'real blackout shortened to 90s');
  assert.ok(!serverSrc.includes('MM_VB_CF_UNTIL = Date.now() + 300000;'), 'no 5-minute vidbolt blackout left');
});

test('442 mm resolver bench may run under traffic only while blacked out (reset path)', () => {
  const a = serverSrc.indexOf('async function mmResolverBenchWave()');
  const b = serverSrc.indexOf('function mmScore(', a);
  assert.ok(a > 0 && b > a, 'bench wave slice found');
  const gate = serverSrc.slice(a, b);
  assert.ok(gate.includes("((typeof INFLIGHT_STREAM !== 'undefined' && INFLIGHT_STREAM > 0) && !(typeof MM_VB_CF_UNTIL !== 'undefined' && MM_VB_CF_UNTIL > now0))"),
    'traffic exemption only during vidbolt blackout');
});

test('442 mmResolveText: answered-empty → MM_EMPTY; transport/CF failure → empty string', async () => {
  const a = serverSrc.indexOf('function mmResolveHasSources(');
  const b = serverSrc.indexOf('async function mmVidbolt(', a);
  assert.ok(a > 0 && b > a, 'resolver slice found');
  const slice = serverSrc.slice(a, b);
  const mk = (fetch) => {
    const ctx = {
      AbortSignal, VB_REF: 'https://vidbolt.xyz/', UA: 'test-agent', setTimeout,
      fetch, mmRacePool: async () => { throw new Error('blocked'); }, racePool: async () => { throw new Error('exhausted'); },
    };
    vm.createContext(ctx);
    vm.runInContext(slice + ';globalThis.go=mmResolveText;globalThis.ME=MM_EMPTY', ctx);
    return ctx;
  };
  // clean catalog miss: API answered, sources array empty
  const miss = mk(async () => ({ ok: true, text: async () => '{"stream":{"sources":[]}}' }));
  assert.equal(await miss.go('https://vidbolt.xyz/api/resolve?type=movie&id=1', 500), miss.ME,
    'answered-empty must classify as catalog miss');
  // transport failure: everything rejects
  const down = mk(async () => { throw new Error('netdown'); });
  assert.equal(await down.go('https://vidbolt.xyz/api/resolve?type=movie&id=1', 500), '',
    'unanswered failure stays plain empty (CF/transport class)');
  // CF block page: answered ok but not JSON
  const blocked = mk(async () => ({ ok: true, text: async () => '<html>blocked</html>' }));
  assert.equal(await blocked.go('https://vidbolt.xyz/api/resolve?type=movie&id=1', 500), '',
    'non-JSON answer stays plain empty (CF/transport class)');
});

test('442 mmAddCandidates pulls proven POOL + PX_LOCAL reserve before the free feed', () => {
  const a = serverSrc.indexOf('function mmAddCandidates(');
  const b = serverSrc.indexOf('setTimeout(() => {', a);
  assert.ok(a > 0 && b > a, 'mmAddCandidates slice found');
  const ctx = {
    Date, Math, process: { env: {} },
    MM_POOL: [{ px: '1.1.1.1:8080', ms: 2000 }],
    MM_ADDED: new Map(), MM_RUN: new Map(), MM_LASTOK: new Map(), MM_COOL: new Map(), MM_DISC_SEEN: new Set(),
    MM_DISCOVERY: { candidates: () => ['8.8.8.8:8080'] },
    POOL: [{ px: '5.6.7.8:9000', ms: 400 }],
    PX_LOCAL: ['9.9.9.9:8080'],
  };
  vm.createContext(ctx);
  vm.runInContext(serverSrc.slice(a, b) + ';globalThis.add=mmAddCandidates', ctx);
  const n = ctx.add(10);
  const pxs = ctx.MM_POOL.map(c => c.px);
  assert.ok(pxs.includes('5.6.7.8:9000'), 'bench POOL candidate enters');
  assert.ok(pxs.includes('9.9.9.9:8080'), 'local reserve candidate enters');
  assert.ok(pxs.includes('8.8.8.8:8080'), 'free feed still fills the remainder');
  assert.ok(n >= 3, 'all three proven sources counted');
  assert.ok(pxs.includes('1.1.1.1:8080'), 'boot-file member untouched');
});

test('442 CineJoy: candidateSource wiring + TMDB metadata fallback', () => {
  assert.ok(serverSrc.includes('candidateSource: () => {'), 'server wires the proven-pool candidate source');
  assert.ok(cjSrc.includes("'vidy-pool-seed'"), 'init() seeds the trainer from the proven pool');
  assert.ok(cjSrc.includes('fallbackSample(identity)'), '_streams falls back instead of zeroing the tap');
  assert.ok(cjSrc.includes('metadata-fallback'), 'fallback emits an observable event');
  assert.ok(cjSrc.includes("(sample.title || ('TMDB ' + sample.tmdb))"), 'cards stay readable without metadata');
  const { fallbackSample } = require('../../tools/vidy-runtime/cinejoy.cjs');
  const mv = fallbackSample({ type: 'movie', id: '603', season: 0, episode: 0 });
  assert.equal(mv.tmdb, '603');
  assert.equal(mv.type, 'movie');
  assert.equal(mv.title, '', 'no misleading title hint goes to the protocol');
  const tv = fallbackSample({ type: 'tv', id: 'tmdb1396', season: 3, episode: 7 });
  assert.equal(tv.tmdb, '1396');
  assert.equal(tv.season, '3');
  assert.equal(tv.episode, '7');
  assert.equal(fallbackSample({ type: 'movie', id: 'tt1375666' }), null, 'imdb-only id still requires the mapping');
  assert.equal(fallbackSample({ type: 'movie', id: 'imdb603' }), null, 'imdb-prefixed id still requires the mapping');
});

function cjFixture(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cj442-' + tag + '-'));
  const { Pool } = require('../../tools/vidy-runtime/cinejoy-pk/src/pool.cjs');
  const pool = new Pool({ file: path.join(dir, 'cinejoy_pk_pool.json') });
  return { pool, close: () => { try { pool.close(); } catch (e) { } fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('442 refill jobs: vidy-pool-seed explores ahead of free feed; fresh still beats static seed', () => {
  const { Refiller } = require('../../tools/vidy-runtime/cinejoy-pk/src/refill.cjs');
  const f1 = cjFixture('seeded');
  try {
    f1.pool.add(['http://4.2.2.1:8080', 'http://4.2.2.2:8080'], 'seed');
    f1.pool.add(['http://4.2.2.3:8080'], 'fresh public candidate feed');
    f1.pool.add(['http://4.2.2.4:8080'], 'vidy-pool-seed');
    const seededNode = f1.pool.node('http://4.2.2.4:8080');
    const ref = new Refiller({ pool: f1.pool }, { limit: 1, target: 4 });
    const first = ref.jobs()[0];
    assert.equal(first.id, seededNode.id, 'proven-pool seed must be explored first');
    assert.equal(ref.cursor, 0, 'seeded pick must not advance the static cursor');
  } finally {
    f1.close();
  }
  const f2 = cjFixture('fresh');
  try {
    f2.pool.add(['http://4.2.2.1:8080', 'http://4.2.2.2:8080'], 'seed');
    f2.pool.add(['http://4.2.2.3:8080'], 'fresh public candidate feed');
    const freshNode = f2.pool.node('http://4.2.2.3:8080');
    const ref2 = new Refiller({ pool: f2.pool }, { limit: 1, target: 4 });
    const firstJob = ref2.jobs()[0];
    assert.equal(firstJob.id, freshNode.id, 'fresh public feed still beats the static seed backlog');
    assert.equal(ref2.cursor, 0, 'fresh priority pick must not advance static cursor past static seeds');
  } finally {
    f2.close();
  }
});
