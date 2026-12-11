/* v1.34.500-family — MLS লিংক-রেস: ৩-প্রক্সি, ৪৮-স্লট, মৃত-ডিরেক্ট-স্কিপ। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v500-family: mls link race widened + direct-dead skip', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes('MLSLINKPX || 3'), '3-proxy race default');
  assert.ok(src.includes('pxsPick(key, 16)'), 'wider candidate list');
  assert.ok(src.includes('MLSLINKRACEMAX || 48'), 'slot cap 48');
  assert.ok(src.includes('MLS_DIRECT_DEAD'), 'direct-dead map');
  assert.ok(src.includes('_directGo'), 'conditional direct leg');
  assert.ok(src.includes('MLSCAP || 10500'), 'mls budget unchanged');
  assert.ok(src.includes('MLSN || 28'), 'mls card cap unchanged');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 500, 'version >= 500');
});
