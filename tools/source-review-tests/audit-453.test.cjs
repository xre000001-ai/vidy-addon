/* v1.34.453 — global warm keeper (user: "sob kisu jate warm thake emon bebosta koro";
   FIRST_TAP_REVISION R2). One warm step per tick, idle-gated, never in the tap race:
   1) globalWarmTick + single-flight + idle gates (INFLIGHT / LAST_STREAM_AT / MMR / loopOk)
   2) step coverage: meta (name+year+imdb), tw, rt, mlb, mls, hm, vsp, hd — each timeout-raced
   3) timers: WARMBOOT (first) + WARMMS (cycle) ; fast-source list untouched
   4) observability: /_health.warm + /_warm endpoint (?force=1)
   5) non-coupling: no globalWarmTick reference inside the withSources→getSources scheduler region */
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
});

test('warm steps cover the cold six + meta, each timeout-raced', () => {
  const i = src.indexOf('async function globalWarmTick');
  const body = src.slice(i, src.indexOf('setTimeout(() => { globalWarmTick()', i));
  for (const needle of [
    'nameForTmdb(WARM_ID', 'yearForTmdb(WARM_ID', 'tmdbToImdb(String(WARM_ID)',
    "twrStreams(TWBASE, 'toonworld'", "twrStreams(RTBASE, 'raretoons'",
    'mlbdTask(', 'mlsTask(', 'hmStreams(WARM_ID', 'vspStreams(WARM_ID', 'hdStreams(',
  ]) assert.ok(body.includes(needle), 'step missing: ' + needle);
  assert.ok(body.includes('WARMTMO || 15000'), 'per-step timeout race');
  assert.ok(body.includes("return 'meta'") && body.includes("return 'hd'"), 'step names for logging');
});

test('warm timers: WARMBOOT first step + WARMMS cycle, env-tunable', () => {
  assert.ok(/setTimeout\(\(\) => \{ globalWarmTick\(\)\.catch\(\(\) => \{ \}\); \}, Number\(process\.env\.WARMBOOT \|\| 90000\)\)/.test(src), 'boot delay 90s');
  assert.ok(/setInterval\(\(\) => \{ globalWarmTick\(\)\.catch\(\(\) => \{ \}\); \}, Number\(process\.env\.WARMMS \|\| 45000\)\)/.test(src), 'cycle 45s/step');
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
