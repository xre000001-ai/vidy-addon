/* v1.34.482-family — CineJoy add() respects maxNodes। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v482-family: add caps at maxNodes; version >= 482', () => {
  const pool = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy-pk', 'src', 'pool.cjs'), 'utf8');
  assert.ok(pool.includes('if(count>=this.maxNodes)break;'), 'add cap = maxNodes');
  assert.ok(!pool.includes('if(count>=5000)break;'), 'hardcoded 5000 gone');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(parseInt(String(pkg.version).split('.')[2], 10) >= 482, 'version >= 482');
});
