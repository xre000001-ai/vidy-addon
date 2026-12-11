/* v1.34.498-family — Soapbox-নাম + সাইটের-ক্যাটাগরি + ４kHdHub-লুকঅ্যালাইক + মডিউল-নিরাপত্তা। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v498-family: soapbox display + site genres + kh glyph + burst guards', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const mod = fs.readFileSync(path.join(root, 'tools/vidy-runtime/trimz.cjs'), 'utf8');
  assert.ok(src.includes("name: 'Soapbox'"), 'manifest catalog renamed Soapbox');
  assert.ok(src.includes('TRZ_LIB.GENRES.map(g => g.n)'), 'genre options from module');
  assert.ok(src.includes("['soapbox', 'Soapbox'], ['trimz', 'Soapbox']"), 'format canon mapping');
  assert.ok(src.includes("['4khdhub', '\\uFF14kHdHub']"), 'kh lookalike glyph in canon');
  assert.ok(src.includes("tk === 'kh' ? '\\uFF14kHdHub'"), 'kh lookalike glyph in texa fallback');
  assert.ok(!/FMT_SRC_CANON = \[[\s\S]*?'4khdhub', '4kHdHub'/.test(src), 'no ASCII 4kHdHub display left in canon');
  assert.ok(mod.includes('const GENRES = [') && mod.includes("'Zombie'"), '22 site genres listed');
  assert.ok(mod.includes('genre=' + "'") || mod.includes('?genre='), 'feed genre param');
  assert.ok(mod.includes('u229e Soapbox') || mod.includes('⌘ Soapbox') || mod.includes('\\u229e Soapbox'), 'card text renamed Soapbox');
  assert.ok(mod.includes('FEED_FLIGHT') && mod.includes('SERIES_FLIGHT'), 'in-flight dedupe');
  assert.ok(mod.includes('function _shr(m, cap)'), 'explicit cache caps');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 498, 'version >= 498');
});
