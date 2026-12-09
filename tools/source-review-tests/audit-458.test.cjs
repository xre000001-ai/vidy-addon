/* v1.34.458 — stable-415 restoration (user: "amar google drive e dekho, ekta stable
   version ase, sob cheye purono stable version ta, oitai balo cholto vidy").
   Drive artifacts: vidy-1.34.415-stable / STABLE-HM-ONLY tarballs, STATUS doc names
   base commit 87e0192 (fetched via codeload and diffed against HEAD).
   Restored to stable-415 values (collection capacity only — tap path untouched):
   1) PXBMIN 120 -> 720 at all 4 occurrences (keeper-cond, keeper-log, gap, hungry)
   2) PXSAMPLE base 400 -> 1200 (hungry BIG stays 1200)
   3) PX_RAW_CAP 25000 -> 100000 (stable + pre-bot base value)
   NOT changed (report-only, user decides): SCUT 9300 (stable 8600), SDL 11400
   (stable 12000), hedge lanes 0/550/1200 (stable 0/900 + giant 1900), QLISTS 457.
   VALIDITY CARRIED: admission ms<2500 + generate_204 byte-identical. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');

test('458 stable-415 values restored: PXBMIN 720 x4, PXSAMPLE 1200, PXRAWCAP 100000', () => {
  const n = (src.match(/PXBMIN \|\| 720/g) || []).length;
  assert.equal(n, 4, 'PXBMIN 720 at keeper-cond + keeper-log + gap + hungry, got ' + n);
  assert.ok(!/PXBMIN \|\| 120/.test(src), 'no stale PXBMIN||120');
  assert.ok(src.includes('PXSAMPLE || 1200'), 'default sample 1200 (stable flat value)');
  assert.ok(src.includes('PXSAMPLEBIG || 1200'), 'hungry sample 1200 kept');
  assert.ok(src.includes('PXRAWCAP || 100000'), 'raw reservoir 100k (stable value)');
  assert.ok(!/PXRAWCAP \|\| 25000/.test(src), 'no stale 25k reservoir');
  assert.ok(src.includes("const VERSION = '1.34.458';"), 'VERSION bumped');
});

test('458 invariants carried: admission gate + probe target byte-identical', () => {
  assert.ok(src.includes("const PX_PROBE_URL = 'https://www.google.com/generate_204';"), 'probe target unchanged');
  assert.ok(src.includes('r2(ms < 2500 ? { px, ms } : null); }).catch(() => r2(null));'), 'admission <2500 unchanged');
  assert.ok(src.includes("proxiedGet(px, PX_PROBE_URL, 4000)"), '4s probe timeout unchanged');
});

test('458 keeps current-generation vidy machinery (not reverted to stable-415)', () => {
  // 457 source priority (user n=20 scan)
  const q = src.match(/QLISTS = \[[^\]]*\]/);
  assert.ok(q && q[0].indexOf('stormsia') > 0, 'QLISTS located with stormsia');
  assert.ok(q[0].indexOf('stormsia') < q[0].indexOf('proxyscrape.com'), 'QLISTS stormsia-first (457)');
  // 451 fast hedge lanes + refill subsystem
  assert.ok(src.includes("[lane(0), lane(Number(process.env.VYHEDGE || 550)), lane(Number(process.env.VYHEDGE3 || 1200))]"), '3-lane hedge kept');
  assert.ok(src.includes('VYREFILLCD || 3600000') && src.includes('VYREFILLLIM || 120'), 'refill kept');
  // 453-455 warm keeper, 456 probePoolResume
  assert.ok(src.includes('WARM_STEPS'), 'warm keeper kept');
  assert.ok(src.includes('probePoolResume'), 'probePoolResume kept');
  assert.ok(src.includes('vidyNodeOk'), 'vidyNodeOk kept');
  // quotas unchanged
  assert.ok(src.includes('process.env.PXVPC || 1'), 'PXVPC 1 kept');
  assert.ok(src.includes('process.env.PXVQ || 8'), 'PXVQ 8 kept');
});

test('458 fast-source preservation + pool floor invariants', () => {
  // floor/wave: PX_BASE_N keep-first + env-backed bench floor still present
  assert.ok(src.includes('const PX_BASE_N = 34'), 'PX_BASE_N base34 kept');
  assert.ok(/PXBMIN \|\| 720/.test(src), 'bench keeper floor env-backed');
  assert.ok(!/PXRAWCAP \|\| 25000/.test(src), 'reservoir not re-shrunk');
  // stable-era dead sources must not have crept back into QLISTS
  const q = src.match(/QLISTS = \[[^\]]*\]/)[0];
  for (const dead of ['ssl-proxy.html', 'Zaeem20', 'ALIILAPRO', 'litportnet', 'vakhov', 'mmpx12', 'prxchk', 'roosterkid'])
    assert.ok(!q.includes(dead), 'dead source absent from QLISTS: ' + dead);
});
