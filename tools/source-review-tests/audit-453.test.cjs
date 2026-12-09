/* v1.34.453+454 — global warm keeper rev.2 (user: "sob kisu jate warm thake emon bebosta koro",
   then "dekhо aro kisu ki usno rakga jay and carefully revise"; FIRST_TAP_REVISION R2).
   One warm step per tick, idle-gated, never in the tap race:
   1) globalWarmTick + single-flight + idle gates (INFLIGHT / LAST_STREAM_AT / MMR / loopOk)
   2) rev.1 steps: meta (name+year+imdb+findTmdbInfo+epMeta), tw, rt, mlb, mls, hm, vsp, hd
   3) rev.2 steps: fast (nx/mm/m4u/sky), ott/az/dt, addons (nex/tx/lx/cj) — timeout-raced
   4) adaptive loop: WARMFAST first pass (full cycle ~2min after boot) → WARMMS steady; WARMBOOT
   5) observability: /_health.warm + /_warm endpoint (?force=1)
   6) non-coupling: no globalWarmTick reference inside withSources→getSources scheduler region */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');

test('warm keeper: globalWarmTick with single-flight + idle gates', () => {
  const i = src.indexOf('async function globalWarmTick');
  assert.ok(i > 0, 'missing globalWarmTick');
  const body = src.slice(i, src.indexOf('\n', i) + 1600);
  assert.ok(body.includes('if (_warmBusy) return;'), 'single-flight');
  assert.ok(body.includes('INFLIGHT_STREAM > 0'), 'no warm during a stream');
  assert.ok(body.includes('LAST_STREAM_AT < 8000'), 'quiet period after last fg tap');
  assert.ok(body.includes('MMR_ACTIVE_UNTIL'), 'paused during mm streaming');
  assert.ok(body.includes('!loopOk()'), 'paused on lagging loop');
  assert.ok(body.includes('force'), 'force bypass for /_warm?force=1');
  assert.ok(body.includes('WARMTMO || 15000'), 'per-step timeout race');
});

test('rev.1 steps: meta/tw/rt/mlb/mls/hm/vsp/hd coverage', () => {
  const a = src.indexOf('const WARM_STEPS = [');
  const b = src.indexOf('// (WARM_STEPS end)');
  assert.ok(a > 0 && b > a, 'WARM_STEPS array located');
  const body = src.slice(a, b);
  for (const needle of [
    'nameForTmdb(WARM_ID', 'yearForTmdb(WARM_ID', 'tmdbToImdb(String(WARM_ID)',
    'findTmdbInfo(im', 'epMetaForImdb(im',
    "twrStreams(TWBASE, 'toonworld'", "twrStreams(RTBASE, 'raretoons'",
    'mlbdTask(', 'mlsTask(', 'hmStreams(WARM_ID', 'vspStreams(WARM_ID', 'hdStreams(',
  ]) assert.ok(body.includes(needle), 'step missing: ' + needle);
  assert.ok(body.includes("return 'meta'") && body.includes("return 'hd'"), 'step names for logging');
});

test('rev.2 steps: fast batch + ott/az/dt + remote/local addons', () => {
  const a = src.indexOf('const WARM_STEPS = [');
  const b = src.indexOf('// (WARM_STEPS end)');
  const body = src.slice(a, b);
  for (const needle of [
    "nxFor('movie', String(WARM_ID)", 'mmStreams(WARM_ID', 'm4uStreams(WARM_ID', 'skyStreams(WARM_ID',
    'ottStreams(WARM_ID', 'azStreams(WARM_ID', 'dtTask(',
    "nexPFor('movie', 'tmdb:' + WARM_ID", "txPFor('movie', 'tmdb:' + WARM_ID",
    "lxPFor('movie', 'tmdb:' + WARM_ID", "cjPFor('movie', String(WARM_ID)",
    "return 'fast'", "return 'ottaz'", "return 'addons'",
    // v1.34.455: nex ttlIn is the TITLE (route passes tp; needTtl fills card titles) — not undefined
    "nexPFor('movie', 'tmdb:' + WARM_ID, 0, 0, WARM_REQ, undefined, nameForTmdb(WARM_ID, 'movie')",
    // v1.34.455: sub-chain warmth (kickSubs pattern — mbSubs 30min cache + nethex proxy subs)
    'mbSubs(im, \'movie\', 0, 0)', "return 'subs'",
  ]) assert.ok(body.includes(needle), 'rev.2 step missing: ' + needle);
  // safe origins: public originOf for stream fns, fake req for PFor addons
  assert.ok(src.includes('const WARM_ORIGIN = originOf({ headers: {} })'), 'public origin');
  assert.ok(src.includes('const WARM_REQ = { headers: {} }'), 'fake req for addons');
});

test('adaptive loop: WARMFAST first pass → WARMMS steady, WARMBOOT start', () => {
  assert.ok(/const warmLoop = async \(\) => \{/.test(src), 'warmLoop exists');
  assert.ok(/_warmI < WARM_STEPS\.length\) \? Number\(process\.env\.WARMFAST \|\| 8000\)/.test(src), 'fast first pass');
  assert.ok(/: Number\(process\.env\.WARMMS \|\| 45000\)/.test(src), 'steady 45s');
  assert.ok(/setTimeout\(warmLoop, Number\(process\.env\.WARMBOOT \|\| 90000\)\)/.test(src), 'boot delay 90s');
  // gated tick does not advance _warmI → retried next loop (return happens before busy/advance)
  const g = src.indexOf('async function globalWarmTick');
  const w = src.indexOf('_warmBusy = true', g);
  assert.ok(g > 0 && w > g, 'tick located');
  const gb = src.slice(g, w);
  assert.ok(gb.includes('return;'), 'gates return early');
  for (const cond of ['INFLIGHT_STREAM', 'LAST_STREAM_AT', 'MMR_ACTIVE_UNTIL', 'loopOk()']) assert.ok(gb.includes(cond), cond);
  assert.ok(src.indexOf('_warmI++', g) > w, '_warmI advances only after gates passed');
});

test('observability: /_health.warm + /_warm endpoint', () => {
  assert.ok(src.includes('warm: WARM_ST,'), '_health exposes warm state');
  assert.ok(src.includes("p === '/_warm'"), '/_warm endpoint');
  assert.ok(src.includes('WARM_ST.runs++') && src.includes('WARM_ST.last ='), 'runs + last-step recorded');
  assert.ok(src.includes("console.log('[warm] '"), 'keeper log line');
});

test('non-coupling: scheduler region (withSources→getSources) never calls the warm keeper', () => {
  const a = src.indexOf('async function withSources');
  const b = src.indexOf('function getSources(');
  assert.ok(a > 0 && b > a, 'region located');
  assert.ok(!src.slice(a, b).includes('globalWarmTick'), 'no warm call inside the tap scheduler');
  // fast-source launch sites untouched: routes still create promises eagerly at t0 (audit-441/first-tap contract)
  assert.ok(src.includes('const nxP = nxOn ? nxFor('), 'eager nx launch intact');
});
