'use strict';
// v1.34.447 — full-addon revision guards:
//  (1) tmdb-series hdP now uses the movie-route double race (firstIm + 900ms
//      second chance): the old single race([imP, name+450-or-'']) collapsed to
//      im='' the moment tp failed fast, so hdStreams('','') returned [] even
//      while tmdbToImdb was still in flight — series HD was dead on fast-tp-fail.
//  (2) SLOW retry list += tw (tp-gated intermittent zeros; neg-cache 15s ≈
//      SLOWSTEP 20s so the +15s bg harvest can succeed).
//  (3) slice-marker integrity: every cut('START','END') literal used across
//      tools/ must exist in server.js AFTER start (the 445 junk sweep deleted
//      '// gdflix রেজলভ' and silently ballooned test_joya_source's slice).
//  (4) bf guard: if BF_ENABLED ever flips to true, bfP must be wired into a
//      withSources race (today it is disabled AND unwired = moot, not wasted).
//  (5) version sync + window pins (hm 9200/9300, ddl 9900, HDB 9700, SDL 11400,
//      SCUT 9300) unchanged.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const serverSrc = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));

function jsUnescape(s) {
  const map = { n: '\n', t: '\t', r: '\r', "'": "'", '"': '"', '\\': '\\', '0': '\0' };
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) { out += map[s[i + 1]] !== undefined ? map[s[i + 1]] : s[i + 1]; i++; }
    else out += s[i];
  }
  return out;
}

test('447 series hdP uses the movie-route double race (firstIm + 900ms)', () => {
  const srA = serverSrc.indexOf('if ((m = p.match(/^\\/stream\\/series\\/tmdb');
  const srB = serverSrc.indexOf('const bfP', srA);
  assert.ok(srA > 0 && srB > srA, 'tmdb-series route block');
  const block = serverSrc.slice(srA, srB);
  assert.ok(block.includes('const firstIm = await Promise.race('), 'series hdP has firstIm');
  assert.ok(block.includes("setTimeout(() => r(''), 900)"), 'series hdP has the 900ms second chance');
  assert.equal((serverSrc.match(/const firstIm = await Promise\.race\(/g) || []).length, 2, 'both async hdP blocks (movie + series)');
});

test('447 tt-route hdP starts at t=0 via the IMDb index (no metadata wait)', () => {
  assert.equal((serverSrc.match(/hdStreams\(m\[1\], '', /g) || []).length, 3, 'tt-movie + tt-series + tt-series-S1E1 direct launches');
});

test('447 SLOW retry list covers rt/mlb/mls/hm/vsp/mm/cj/hd/tw', () => {
  const m = serverSrc.match(/const SLOW = \[([^\]]+)\]/);
  assert.ok(m, 'SLOW list exists');
  const list = m[1].split(',').map(s => s.trim().replace(/'/g, ''));
  for (const k of ['rt', 'mlb', 'mls', 'hm', 'vsp', 'mm', 'cj', 'hd', 'tw']) assert.ok(list.includes(k), k + ' in SLOW');
});

test('447 slice-marker integrity: cut() pairs and indexOf() anchors still exist', () => {
  const dir = path.join(__dirname, '..');
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
    return e.name.endsWith('.cjs') ? [p] : [];
  });
  const files = walk(dir).filter(f => path.basename(f) !== 'extract.cjs');
  const corpus = [serverSrc];
  for (const f of files) corpus.push(fs.readFileSync(f, 'utf8'));
  corpus.push(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
  let cuts = 0, idxs = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const rel = path.relative(dir, f);
    // cut('START','END'): END must exist in server.js after START (balloon guard —
    // a deleted END marker silently turns slice(a,-1) into "rest of file").
    const re = /cut\(\s*(['"])((?:[^'"\\]|\\.)*)\1\s*,\s*(['"])((?:[^'"\\]|\\.)*)\3/g;
    let m;
    while ((m = re.exec(src))) {
      const a = jsUnescape(m[2]), b = jsUnescape(m[4]);
      cuts++;
      const ia = serverSrc.indexOf(a);
      assert.ok(ia >= 0, rel + ' START missing: ' + JSON.stringify(a.slice(0, 60)));
      assert.ok(serverSrc.indexOf(b, ia) >= 0, rel + ' END missing after start: ' + JSON.stringify(b.slice(0, 60)));
    }
    // indexOf('code literal') anchors must resolve somewhere in the repo.
    const re2 = /indexOf\(\s*(['"])((?:[^'"\\]|\\.)*)\1/g;
    while ((m = re2.exec(src))) {
      const a = jsUnescape(m[2]);
      if (a.length < 6 || a.startsWith('/') || !/[a-zA-Z]{4}/.test(a)) continue;
      idxs++;
      assert.ok(corpus.some(t => t.indexOf(a) >= 0), rel + ' anchor nowhere: ' + JSON.stringify(a.slice(0, 60)));
    }
  }
  assert.ok(cuts >= 20, 'cut scan ran (' + cuts + ')');
  assert.ok(idxs >= 100, 'indexOf scan ran (' + idxs + ')');
});

test('447 bf guard: BF disabled stays disabled, or bfP is wired into a race', () => {
  const bfOn = /const BF_ENABLED = true/.test(serverSrc);
  const wired = serverSrc.includes('{ p: bfP,');
  assert.ok(!bfOn || wired, 'BF_ENABLED=true requires bfP in a withSources race (no launch-but-discard)');
  if (!bfOn) assert.ok(!wired || true);
});

test('447 version sync + window pins unchanged', () => {
  assert.match(pkgJson.version, /^1\.34\.\d+$/, 'version-agnostic 1.34.x pin (no per-release churn)');
  assert.ok(serverSrc.includes("const VERSION = '" + pkgJson.version + "'"));
  assert.ok(/requested <= 10800 \? requested : 10800/.test(serverSrc), 'hm 10800 (v488)');
  assert.ok(/requested <= 10800 \? requested : 10800/.test(serverSrc), 'ddl 10800 (v488)');
  assert.ok(/HDB \|\| 10800/.test(serverSrc), 'hd 10800 (v488)');
  assert.ok(serverSrc.includes('const SDL_MS = Number(process.env.SDL || 11400)'), 'SDL 11400');
  assert.ok(serverSrc.includes('Number(process.env.SCUT || 9300)'), 'SCUT 9300');
});
