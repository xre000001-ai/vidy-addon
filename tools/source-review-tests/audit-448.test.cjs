'use strict';
// v1.34.448 — full-addon revision guards:
//  (1) proven-dead code stays deleted: getSeed (+ seedCache/seedInflight) and
//      rtWarm (+ RTW_TS) had ZERO call-sites repo-wide (the live seed path is
//      seedViaPxRaw/pooledGet; rt prewarm moved to the w1 tCore query) — a
//      future sweep must not resurrect them, and nobody should re-add callers.
//  (2) withNx remains as the slice anchor for hdhub/test-first-tap-load.cjs
//      (that test vm-executes s.slice(twRtPrewarm, withNx)).
//  (3) nethex child-route parity: every path the parent requests from NEXBASE
//      (/manifest.json /health /stream/ /subtitles/ /debug/ring) must exist as
//      a literal route in nethex/server.js.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const serverSrc = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const childSrc = fs.readFileSync(path.join(__dirname, '../../nethex/server.js'), 'utf8');

test('448 dead code stays deleted: getSeed/seedCache/seedInflight and rtWarm/RTW_TS', () => {
  for (const name of ['function getSeed(', 'let seedCache', 'let seedInflight', 'function rtWarm(', 'const RTW_TS']) {
    assert.ok(!serverSrc.includes(name), name + ' must stay deleted (0 call-sites repo-wide)');
  }
  assert.ok(serverSrc.includes('async function seedViaPxRaw('), 'live seed path present');
  assert.ok(serverSrc.includes('function pooledGet('), 'pooled metadata path present');
});

test('448 withNx slice anchor survives (hdhub test-first-tap-load vm-slice)', () => {
  assert.ok(serverSrc.includes('async function withNx('), 'withNx is the end-anchor of the twRtPrewarm slice');
  const a = serverSrc.indexOf('function twRtPrewarm('), b = serverSrc.indexOf('async function withNx(', a);
  assert.ok(a >= 0 && b > a, 'slice order twRtPrewarm -> withNx');
});

test('448 nethex parent->child route parity', () => {
  for (const p of ["/manifest.json", "'/health'", "'/debug/ring'"]) {
    assert.ok(childSrc.includes(p), 'child serves ' + p);
  }
  assert.ok(/pathname === '\/manifest\.json'/.test(childSrc), 'child /manifest.json route');
  assert.ok(/pathname === '\/health'/.test(childSrc), 'child /health route');
  assert.ok(/u\.pathname\.match\(\/\^\\\/stream\\\//.test(childSrc), 'child /stream/ route');
  assert.ok(/u\.pathname\.match\(\/\^\\\/subtitles\\\//.test(childSrc), 'child /subtitles/ route');
  for (const used of ["NEXBASE + '/debug/ring'", "NEXBASE + '/health'", "NEXBASE + '/stream/'", "NEXBASE + '/subtitles/'"]) {
    assert.ok(serverSrc.includes(used), 'parent uses ' + used);
  }
});
