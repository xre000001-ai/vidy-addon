/* v1.34.481-family — CineJoy lean+ranked pool: prune + speed-first rank + fastest-3; mass kept (cap ≥1000)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
test('v481-family: lean knobs + prune + speed-first rank + fastest surface + mass kept', () => {
  const cj = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy.cjs'), 'utf8');
  assert.ok(/CINEJOY_MAXNODES \|\| [1-9]000/.test(cj), 'pool cap >= 1000 (mass kept)');
  assert.ok(cj.includes("CINEJOY_UNPROVENMS || 21600000"), 'never-proven window 6h');
  assert.ok(cj.includes("pool.prune({ room: Math.min(1200, Math.floor(addresses.length / 3)) })"), 'prune before inflow');
  assert.ok(cj.includes("CINEJOY_FRESHMS || 1800000"), 'abundance intact');
  const pool = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'cinejoy-pk', 'src', 'pool.cjs'), 'utf8');
  assert.ok(pool.includes('maxNodes=5000,maxUnprovenAgeMs=21600000'), 'constructor defaults');
  assert.ok(pool.includes('prune({room=0}={})'), 'prune method');
  assert.ok(/pruned:\d/.test(pool), 'pruned metric');
  assert.ok(pool.includes('proof.at)/1000*2+'), 'speed-first rank (age weight 2)');
  assert.ok(!pool.includes('proof.at)/1000*15+'), 'old age-dominant rank gone');
  assert.ok(pool.includes('fastest[s]=ranked.slice(0,3).map'), 'fastest-3 surfaced');
  assert.ok(pool.includes('!this.busy.has(n.id)&&(n.discoveredAt||0)'), 'busy nodes never pruned');
});
