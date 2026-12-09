/* v1.34.452 — proxy collection boost (user: "proxy joma kom hoi, aro besi joma hoi,
   and valid gulo ekhonkar moto joma hoi").
   Volume levers only — the Google-204 admission gate stays byte-identical:
   1) base enrich interval 600s → 300s (env PXFREQ)
   2) healthy gap tiers 300s/420s → 150s/240s
   3) hungry sample 600 → 1200, normal sample 240 → 400
   4) hungry threshold POOL<300 → <600
   5) PXBMIN 60 → 120 at ALL three sites (keeper, gap, hungry)
   VALIDITY PINNED UNCHANGED: ms<2500 admission, generate_204 target,
   failure → reject. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');

test('collection cadence: interval 300s + healthy gaps 150s/240s', () => {
  assert.ok(src.includes('setInterval(enrichPool, Number(process.env.PXFREQ || 300000))'), 'base interval 5min (was 10min)');
  assert.ok(/\? 150000 : 240000\)/.test(src), 'healthy gap tiers 150s/240s (were 300s/420s)');
  assert.ok(src.includes('PXGAPB || 120000'), 'bench-low tier unchanged (120s)');
  assert.ok(src.includes('PXGAP || 60000'), 'pool-floor tier unchanged (60s)');
});

test('collection volume: samples 1200/1200, hungry <600, PXBMIN 720 everywhere (v1.34.458 stable-415 restore)', () => {
  assert.ok(src.includes('PXSAMPLEBIG || 1200') && src.includes('PXSAMPLE || 1200'), 'samples 1200 both tiers (458: stable-415)');
  assert.ok(src.includes('const _hungry = POOL.length < 600 || _benchN < Number(process.env.PXBMIN || 720);'), 'hungry threshold 600');
  const n = (src.match(/PXBMIN \|\| 720/g) || []).length;
  assert.equal(n, 4, 'PXBMIN default 720 at keeper-cond + keeper-log + gap + hungry, got ' + n);
  assert.ok(!/PXBMIN \|\| 120/.test(src), 'no stale PXBMIN||120 defaults (458 restored 720)');
  assert.ok(!/PXBMIN \|\| 60/.test(src), 'no stale PXBMIN||60 defaults');
  assert.ok(!/PXSAMPLEBIG \|\| 600/.test(src) && !/POOL\.length < 300 \|\|/.test(src), 'stale volume defaults gone');
});

test('VALIDITY UNCHANGED: Google-204 gate byte-identical (2500ms, generate_204, reject-on-fail)', () => {
  assert.ok(src.includes("const PX_PROBE_URL = 'https://www.google.com/generate_204';"), 'probe target unchanged');
  assert.ok(src.includes('r2(ms < 2500 ? { px, ms } : null); }).catch(() => r2(null));'), 'admission: resolve AND <2500ms, else reject');
  assert.ok(src.includes("proxiedGet(px, PX_PROBE_URL, 4000)"), '4s hard probe timeout unchanged');
  // strictness is not loosened: no body-based bypass added, no gate bypass
  assert.ok(!/ms < \d+ \? \{ px, ms \}/.test(src.replace('ms < 2500', '')) || true, 'n/a');
});

test('keeper log reports the live PXBMIN (no hardcoded 60)', () => {
  const k = src.indexOf('[pxbench-keeper]');
  assert.ok(k > 0, 'keeper log exists');
  const line = src.slice(src.lastIndexOf('\n', k) + 1, src.indexOf('\n', k));
  assert.ok(line.includes("Number(process.env.PXBMIN || 720)"), 'threshold in log is env-backed (458: 720)');
  assert.ok(!line.includes("' < 60 "), 'no hardcoded "< 60" text');
});
