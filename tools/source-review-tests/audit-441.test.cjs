'use strict';
// v1.34.441 — proxy collection: local reserve (pxhttp etc.) into enrichPool candidates,
// hungry bigger sample, bench<60 fast gap. Behavioral: real enrichPool in a VM with stubbed I/O.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('441 version sync', () => {
  assert.match(pkgJson.version, /^1\.34\.4(?:4[1-9]|[5-9]\d)$/);
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
});

test('441 collection source anchors (PX_LOCAL, sample split, hungry gap)', () => {
  // local reserve reads pxhttp.json + sibling files, plain ip:port only, env-capped
  assert.ok(serverSrc.includes('const PX_LOCAL = (() => {'));
  assert.ok(serverSrc.includes("for (const f of ['pxhttp.json', 'pxbig.json', 'px.json', 'proxies.json'])"));
  assert.ok(serverSrc.includes('/^\\d{1,3}(?:\\.\\d{1,3}){3}:\\d{2,5}$/'));
  assert.ok(serverSrc.includes('PXLOCALCAP || 40000'));
  // sample = half remote + half local (all-remote when no local), hungry → bigger sample
  assert.ok(serverSrc.includes('const cands = remoteC.concat(localC);'));
  assert.ok(serverSrc.includes('!have.has(px) && !rset.has(px)'));
  assert.ok(serverSrc.includes('remoteC.slice(0, rShare).concat(localC.slice(0, sampleN - rShare))'));
  assert.ok(serverSrc.includes('const _hungry = POOL.length < 600 || _benchN < Number(process.env.PXBMIN || 720);')); // ★ v1.34.458: hungry 600, PXBMIN 720 (stable-415)
  assert.ok(serverSrc.includes('PXSAMPLEBIG || 1200')); // ★ v1.34.452: hungry sample 1200 (gate 2500ms unchanged)
  assert.ok(serverSrc.includes('PXSAMPLE || 1200')); // ★ v1.34.458: default sample 400→1200 (stable-415)
  // gap: POOL≥150 but bench<720 → 2min tier (previously the bench trigger hit the 300s gap)
  assert.ok(serverSrc.includes('PXGAPB || 120000'));
  assert.ok(serverSrc.includes('_benchN < Number(process.env.PXBMIN || 720) ? Number(process.env.PXGAPB || 120000)'));
  // pxRawPush still runs on the merged list (remote first → newest in PX_RAW)
  const iRaw = serverSrc.indexOf('pxRawPush(cands);');
  const iLocal = serverSrc.indexOf('const localC = shuffle(PX_LOCAL.filter');
  assert.ok(iRaw > 0 && iLocal > 0 && iRaw > iLocal, 'pxRawPush after local merge');
});

const REGION = (() => {
  const a = serverSrc.indexOf('const PX_BASE_N = 34');
  const b = serverSrc.indexOf('// ---------- মেমো', a);
  assert.ok(a > 0 && b > a, 'enrichPool region located');
  return serverSrc.slice(a, b);
})();

// Real enrichPool + PX_LOCAL + pxRawPush evaluated in a VM; only network/fs are stubbed.
function mkCtx(opts) {
  const o = opts || {};
  const probeCalls = [];
  const ctx = {
    Date, Math, Number, String, Object, Array, Set, Map, Promise, JSON, Error, parseInt,
    console, setTimeout, clearTimeout,
    process: { env: {}, uptime: () => 9999 },
    path: require('node:path'),
    __dirname: root,
    fs: {
      readFileSync: p => {
        if (String(p).endsWith('pxhttp.json')) return JSON.stringify(['9.9.9.9:8080', '8.8.8.8:8080', '1.1.1.1:80']);
        throw new Error('ENOENT ' + p);
      },
      promises: { writeFile: () => Promise.resolve() },
    },
    POOL: o.pool || [{ px: 'seed:1', ms: 10 }],
    MMR_ACTIVE_UNTIL: 0,
    INFLIGHT_STREAM: 0,
    loopOk: () => true,
    PX_PROBE_URL: 'https://www.google.com/generate_204',
    VIDY_OK: new Map(),
    PX_SITE: new Set(o.bench || []),
    MM_POOL: [], MM_CAP: 1000, mmSave: () => { },
    VSP_POOL: [], VSP_CAP: 1000, vspSave: () => { },
    DBG: false,
    directGet: o.directGet || (async () => '2.2.2.2:80\n3.3.3.3:8080\n4.4.4.4:3128'),
    proxiedGet: async px => { probeCalls.push(px); return '<html>ok</html>'; },
    probeCalls,
  };
  vm.createContext(ctx);
  vm.runInContext(REGION, ctx);
  return ctx;
}

test('441 enrichPool behavioral: remote + local both probed and collected', async () => {
  const ctx = mkCtx();
  await vm.runInContext('enrichPool()', ctx);
  const pxOf = ctx.POOL.map(c => c.px);
  // remote fixture and local reserve both entered POOL (google-204 stub passes everyone)
  assert.ok(pxOf.includes('2.2.2.2:80'), 'remote candidate collected');
  assert.ok(pxOf.includes('9.9.9.9:8080'), 'local reserve candidate collected');
  // the sample actually probed both halves
  assert.ok(ctx.probeCalls.includes('2.2.2.2:80'), 'remote probed');
  assert.ok(ctx.probeCalls.includes('9.9.9.9:8080'), 'local probed');
  // pxRawPush got the merged list (feeds sweep/refill → VIDY_OK growth)
  assert.ok(vm.runInContext('PX_RAW.includes("9.9.9.9:8080")', ctx), 'local in PX_RAW');
  assert.ok(vm.runInContext('PX_RAW.includes("2.2.2.2:80")', ctx), 'remote in PX_RAW');
  // seed kept at the head (PX_BASE_N base preserved)
  assert.equal(pxOf[0], 'seed:1');
});

test('441 enrichPool behavioral: no internet → sample still collects from local reserve', async () => {
  const ctx = mkCtx({ directGet: async () => '' });
  await vm.runInContext('enrichPool()', ctx);
  const pxOf = ctx.POOL.map(c => c.px);
  assert.ok(pxOf.includes('9.9.9.9:8080'), 'local collected even with empty remote lists');
  assert.ok(pxOf.includes('8.8.8.8:8080'), 'second local collected too');
  assert.ok(ctx.probeCalls.includes('1.1.1.1:80'), 'local half probed when remote empty');
  assert.ok(!ctx.probeCalls.includes('2.2.2.2:80'), 'no remote candidates exist');
});

test('441 enrichPool behavioral: bench<PXBMIN runs at 130s (120s tier); bench≥720 skips at 130s (150s gap)', async () => {
  const pool = Array.from({ length: 800 }, (_, i) => ({ px: 'p' + i, ms: 10 }));
  const ctx = mkCtx({ pool, directGet: async () => '' }); // PX_SITE empty → bench 0 < PXBMIN(720) → gap 120000
  vm.runInContext('_lastEnrich = Date.now() - 130000', ctx);
  const before = ctx.probeCalls.length;
  await vm.runInContext('enrichPool()', ctx);
  assert.ok(ctx.probeCalls.length > before, 'bench<PXBMIN: enrich runs at 130s (gap 120s tier)');

  // now bench ≥ PXBMIN(720) → gap falls back to healthy 150s (VIDY_OK empty) → same 130s age must SKIP
  for (let i = 0; i < 720; i++) ctx.PX_SITE.add('p' + i);
  vm.runInContext('_lastEnrich = Date.now() - 130000', ctx);
  const before2 = ctx.probeCalls.length;
  await vm.runInContext('enrichPool()', ctx);
  assert.equal(ctx.probeCalls.length, before2, 'bench≥720: 130s is inside the 150s gap → skipped');
});

test('441 enrichPool behavioral: healthy POOL (≥600) with bench≥720 keeps the default 1200 sample', async () => {
  const pool = Array.from({ length: 800 }, (_, i) => ({ px: 'q' + i, ms: 10 }));
  const bench = Array.from({ length: 720 }, (_, i) => 'q' + i);
  const ctx = mkCtx({ pool, bench, directGet: async () => '' });
  await vm.runInContext('enrichPool()', ctx);
  // not hungry → sampleN 1200 (PXSAMPLE default), all local (remote empty) → probe count ≤ 1200
  assert.ok(ctx.probeCalls.length > 0 && ctx.probeCalls.length <= 1200,
    'healthy pool keeps default sample size, got ' + ctx.probeCalls.length);
});
