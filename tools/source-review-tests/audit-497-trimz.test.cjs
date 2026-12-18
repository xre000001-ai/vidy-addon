/* v1.34.497-family — Trimz (trimz.tv) নতুন-সোর্স: ক্যাটালগ+meta+স্ট্রিম। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v497-family: trimz module + manifest/catalog/meta/stream wiring', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const mod = fs.readFileSync(path.join(root, 'tools/vidy-runtime/trimz.cjs'), 'utf8');
  assert.ok(fs.existsSync(path.join(root, 'tools/vidy-runtime/trimz.cjs')), 'module exists');
  assert.ok(mod.includes('api.trimz.tv'), 'soapbox API base');
  assert.ok(mod.includes('muxPlaybackUrl'), 'mux playback extraction');
  assert.ok(mod.includes("id: 'trimz:' + x.slug"), 'meta id prefix');
  assert.ok(src.includes("require('./tools/vidy-runtime/trimz.cjs')"), 'wired');
  assert.ok(src.includes("catalogs.push({ type: 'series', id: 'trimz'"), 'manifest catalog');
  assert.ok(src.includes("idPrefixes: ['tt', 'tmdb', 'trimz']"), 'stream idPrefixes');
  assert.ok(src.includes('customSeriesPrefixes') && src.includes("customSeriesPrefixes.push('trimz')"), 'meta resource');
  assert.ok(src.includes('TRZ_LIB.catalog('), 'catalog route');
  assert.ok(src.includes('TRZ_LIB.meta('), 'meta route');
  assert.ok(src.includes('TRZ_LIB.streams('), 'stream route');
  assert.ok(src.includes('o.trimz ='), 'srcstats counter');
  assert.ok(src.includes('URLSearchParams((req.url'), 'query-extra params');
  assert.ok(src.includes('trimz: 1'), 'default-on config');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 497, 'version >= 497');
});
