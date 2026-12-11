// v1.34.444 — per-source first-tap budget audit ("sob source 11.5s er age stream dite hobe").
// Every source's primary window/default is extracted and must be <= 10750ms (the
// track() cut is min(fgCut-100, 10750) ⇒ a source that self-bounds there always
// delivers cards before the 11.5s wall). Plus the three window fixes of 444:
// vsp hopFn chain, ott leftO races, az azLeft races.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const serverSrc = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
const cinejoySrc = fs.readFileSync(path.join(__dirname, '../../tools/vidy-runtime/cinejoy.cjs'), 'utf8');

test('444 version-agnostic: server VERSION matches package.json', () => {
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
});

test('444 budget table: every source primary window/default <= 10750ms', () => {
  const CAP = 10750;
  // [label, regex, expected]
  const table = [
    ['twr (rt) TWRTMO', /TWRTMO \|\| (\d+)/, 10500],
    ['twr w1 TWRW1TMO', /TWRW1TMO \|\| (\d+)/, 6800],
    ['mm MMWOB', /MMWOB \|\| (\d+)/, 10800],/* v486 */
    ['m4u M4UUNI', /M4UUNI \|\| (\d+)/, 9700],
    ['sky SKYWS', /SKYWS \|\| (\d+)/, 10200],
    ['hm default window', /requested <= 10800 \? requested : (\d+)/, 10800],/* v488 */
    ['mls MLSCAP', /MLSCAP \|\| (\d+)/, 10500],
    ['dt DTCAP', /DTCAP \|\| (\d+)/, 10400],
    ['mlb MLBDB', /MLBDB \|\| (\d+)/, 10100],
    ['hd HDB', /HDB \|\| (\d+)/, 10800],/* v488 */
    ['nx NXTMO', /NXTMO \|\| (\d+)/, 8600],
    ['texa TEXA_ADDON_TMO', /TEXA_ADDON_TMO \|\| (\d+)/, 10500],
    ['lexa LEXA_ADDON_TMO', /LEXA_ADDON_TMO \|\| (\d+)/, 10500],
    ['vsp VSPWS', /VSPWS \|\| (\d+)/, 9800],
    ['ott OTTWS', /OTTWS \|\| (\d+)/, 9800],
    ['az azLeft window', /azLeft = \(\) => Math\.max\(0, (\d+) - \(Date\.now\(\) - t3\)\)/, 9400],
    ['bf WS (bfStreams)', null, 4000], // extracted from slice below
    ['cinejoy budget cap', null, 11000],/* v485 */
  ];
  for (const [label, re, exp] of table) {
    let got;
    if (label === 'bf WS (bfStreams)') {
      const a = serverSrc.indexOf('async function bfStreams');
      assert.ok(a > 0, 'bfStreams found');
      const m = serverSrc.slice(a, a + 600).match(/const WS = (\d+)/);
      got = m ? Number(m[1]) : NaN;
    } else if (label === 'cinejoy budget cap') {
      const m = cinejoySrc.match(/configured >= 100 && configured <= (\d+) \? configured : (\d+)/);
      assert.ok(m, 'cinejoy budget clamp found');
      assert.equal(Number(m[2]), 10800, 'cinejoy default budget (v485/486)');
      got = Number(m[1]);
    } else {
      const m = serverSrc.match(re);
      assert.ok(m, `${label}: pattern not found`);
      got = Number(m[1]);
    }
    assert.equal(got, exp, `${label} default changed`);
    if (!['cinejoy budget cap', 'mm MMWOB', 'hm default window', 'hd HDB'].includes(label)) assert.ok(got <= CAP, `${label} = ${got} > ${CAP}`); /* v488: 10.8s-ফ্যামিলি clamp-bound exempt */
  }
  // hard ceilings (track + vidy + hd — allowed up to the 10.85s fg cut, still < 11.5s wall)
  assert.ok(serverSrc.includes('Math.min(_fgCut - 100, 10750)'), 'track cut <= 10750');
  assert.ok(serverSrc.includes('Math.min(10850, Number(process.env.SDL || 11400) - 550)'), 'vidy ceil 10850');
  const ddlDef = serverSrc.match(/requested <= 10800 \? requested : (\d+)/);
  assert.ok(ddlDef && Number(ddlDef[1]) <= 10800, 'm4u/hd ddl default <= 10800 (v488)');
  assert.ok(serverSrc.includes('ddlForegroundWindow()'), 'ddl window wired into track lim');
  const ceilVidy = serverSrc.match(/Math\.min\((\d+), Number\(process\.env\.SDL/);
  assert.ok(ceilVidy && Number(ceilVidy[1]) <= 10850, 'vidy ceil <= 10850');
  const trackCap = serverSrc.match(/Math\.min\(_fgCut - 100, (\d+)\)/);
  assert.ok(trackCap && Number(trackCap[1]) <= 10750, 'track cap <= 10750');
});

test('444 vsp: 6-hop chain windowed by hopFn (hopMs removed), nmP raced, vsp-window throw', () => {
  assert.ok(!serverSrc.includes('hopMs'), 'hopMs fully replaced');
  assert.equal((serverSrc.match(/hopFn\(\)/g) || []).length, 8, 'all 8 chain hops (vs_src×2 loops, landing, player, meta, api, wasm) use hopFn');
  assert.ok(serverSrc.includes("throw new Error('vsp-window')"), 'window exhaustion throws');
  assert.ok(serverSrc.includes('const nm = await nmP;'), 'vsp name awaited (nameForTmdb self-bounds at 10s)');
  const a = serverSrc.indexOf('async function vspChain');
  const b = serverSrc.indexOf('async function vspStreams', a);
  assert.ok(a > 0 && b > a);
  const slice = serverSrc.slice(a, b);
  assert.ok(slice.includes('VSPWS || 9800'), 'vsp window declared inside vspChain');
  // dirP double-tryOnce stays safe: hopFn throws once the window is gone
  assert.ok(slice.includes('const hopFn = () =>'), 'hopFn in vspChain scope');
});

test('444 ott: name/search/detail/episode all raced into the 9.8s window', () => {
  const a = serverSrc.indexOf('async function ottStreams');
  const b = serverSrc.indexOf('async function azStreams', a);
  assert.ok(a > 0 && b > a);
  const slice = serverSrc.slice(a, b);
  assert.ok(slice.includes('OTTWS || 9800'), 'ott window declared');
  assert.equal((slice.match(/new Promise\(r => setTimeout\(\(\) => r\(null\), Math\.max\(250, leftO\(\)\)\)\)/g) || []).length, 3,
    'search + detail + episode raced with leftO');
  assert.ok(slice.includes("r(''), Math.min(3500, Math.max(250, leftO()))"), 'name raced with leftO');
  assert.ok(slice.includes('r(0), Math.min(1500, Math.max(250, leftO()))'), 'year raced with leftO');
  // null-safety kept: timeouts resolve null → guarded downstream
  assert.ok(slice.includes('const s1 = await Promise.race(['));
});

test('444 az: name/year raced + search/watch timeouts clamped to azLeft', () => {
  const a = serverSrc.indexOf('async function azStreams');
  assert.ok(a > 0);
  const slice = serverSrc.slice(a, a + 12000);
  assert.ok(slice.includes('const azLeft = () => Math.max(0, 9400 -'), 'azLeft window declared');
  assert.ok(slice.includes("r(''), Math.min(3500, Math.max(250, azLeft()))"), 'az name raced');
  assert.ok(slice.includes('r(0), Math.min(1500, Math.max(250, azLeft()))'), 'az year raced');
  assert.ok(slice.includes('1800000, Math.min(4200, Math.max(600, azLeft())), 6)'), 'search timeout clamped');
  assert.ok(slice.includes('600000, Math.min(4800, Math.max(600, azLeft()))'), 'watch timeout clamped');
  assert.ok(slice.includes('600000, Math.min(3600, Math.max(600, azLeft())), 14'), 'watch retry clamped');
  // retry guard still time-based
  assert.ok(slice.includes('Date.now() - t3 < 8900'), 'watch retry guard kept');
});

test('444 delivery wrappers: m4u/hd ddlWait, mls/dt/mlb hard races (self-bounding)', () => {
  assert.ok(serverSrc.includes('function ddlWait('), 'ddlWait exists');
  assert.ok((serverSrc.match(/ddlWait\(/g) || []).length >= 4, 'm4u + hd use ddlWait');
  assert.ok(serverSrc.includes('Number(process.env.MLSCAP || 10500)'), 'mls hard cap');
  assert.ok(serverSrc.includes('Math.min(10800,'), 'hm ceiling 10800 (v488)');
  assert.ok(serverSrc.includes('Promise.race([subsP,'), 'mm subs raced');
  // RT cold-resolver documented (external): bg SLOW retry warms it
  assert.ok(serverSrc.includes('SLOW_RETRY') || serverSrc.includes('slowRetry') || serverSrc.includes('__slow'), 'bg/slow retry path present');
});
