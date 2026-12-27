/* v1.34.449 — proxy-pool lifecycle pins (user: "verified pool? scan/bench/dead-delete/accumulate/80+ always?").
   1) enrich bootstrap: empty POOL (lost/corrupt pool file) must NOT block enrichment forever —
      the old `!POOL.length` gate made an empty pool un-fillable (checker/probe also gate on it).
   2) [vy-keeper]: vyReady<80 must be observable in logs (5-min cadence), like [pxbench-keeper].
   3) VYTARGET=80 wiring: refill target + discovery trigger + getParallel thresholds.
   4) refill validate = full session proof (tunnel→seed→sources→speed) before VIDY_OK entry. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');

test('enrich bootstrap: gate allows empty POOL (lost pool file recovers)', () => {
  const i = src.indexOf('async function enrichPool()');
  assert.ok(i > 0, 'missing enrichPool');
  const head = src.slice(i, src.indexOf('\n', src.indexOf('return;', i)) + 1);
  assert.ok(head.includes('PX_ENRICH'), 'env kill-switch kept');
  assert.ok(!head.includes('!POOL.length'), 'old !POOL.length deadlock gate must be gone (empty pool = bootstrap, not brick)');
  assert.ok(/v1\.34\.\d+[\s\S]{0,300}have=empty-safe/.test(src.slice(i, i + 1000)), 'bootstrap comment present'); // version-agnostic (449's own bump broke this pin — same lesson as audit-447)
});

test('[vy-keeper]: vyReady<80 logs every 5 min with refill stats', () => {
  assert.ok(src.includes("console.log('[vy-keeper] ready='"), 'vy-keeper log line');
  assert.ok(src.includes('_vyKeepLog') && src.includes('300000'), '5-min cadence var + gate');
  const st = src.indexOf('_vyKeepLog = Date.now()');
  assert.ok(st > 0, 'keeper timestamp assignment');
  const tail = src.slice(st, st + 400);
  assert.ok(tail.includes('lastWhy='), 'log carries lastWhy (why refill failing)');
  assert.ok(tail.includes('inflight='), 'log carries inflight');
});

test('VYTARGET=140 wiring: refill target + discovery trigger + parallel throttle', () => {
  assert.ok(/target:\s*Number\(process\.env\.VYTARGET \|\| 140\)/.test(src), 'refill target 140 (v1.34.536 memory/churn relief)');
  assert.ok(/vidyReadyCount\(\) < Number\(process\.env\.VYTARGET \|\| 140\) \|\| Date\.now\(\) - \(st\.lastAt/.test(src), 'discovery re-runs while ready<140 (or last >10min)');
  assert.ok(/ready >= 100 \? 3 : \(ready >= 60 \? 8 : 16\)/.test(src), 'getParallel ramp (v1.34.536): >=100->3, >=60->8, else 16');
  assert.ok(/VYREFILLMS \|\| 10000/.test(src), 'refill ticks every 10s');
});

test('refill validate = full session proof (tunnel→seed→sources→speed) before ready', () => {
  const i = src.indexOf('validate: async px => {');
  assert.ok(i > 0, 'missing refill validate');
  const j = src.indexOf('function vidyVLoad', i);
  const body = src.slice(i, j > 0 ? j : i + 6000);
  assert.ok(body.includes('ptunOpen(px, preTmo)') && body.includes('ptunPark('), 'CONNECT+TLS tunnel precheck');
  assert.ok(body.includes('/seed?mediaId=278'), 'vidy seed GET');
  assert.ok(body.includes('/miami/sources'), 'sources decrypt path');
  assert.ok(body.includes("throw new Error('invalid-sources')"), 'junk/non-url sources rejected');
  assert.ok(body.includes("throw new Error('slow-session')"), 'session >5500ms rejected');
  assert.ok(body.includes('vidyNodeOk(px, ms)') && body.includes('entry.sessionProof = Date.now()'), 'nodeOk + persisted session proof');
});
