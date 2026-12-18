/* v1.34.514 — (১) Vidy hot-তালিকায় atlanta→nashville (ইউজার: "Atlanta er poriborte Nashville server ta ki dewa jai")
   (২) /_vpool live-dump route — deploy-madhye warm-state bake (ইউজার: "deploy update e bar bar jate kisu reset na hoi") */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');

test('514 SRV: nashville in all hot lists, atlanta only in SERVERS family + PRIO', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes("'miami,boise,phoenix,seattle,nashville,austin,chicago,vegas,oakland,portland,reno,munich,berlin,delhi,paris,dallas'"), 'SRV_KEEP default: all 16 live servers in');
  assert.ok(!src.includes("'miami,boise,atlanta,munich,chicago,vegas,oakland,portland,reno'"), 'SRV_KEEP old default gone');
  assert.ok(src.includes("const GIANT = ['miami', 'boise', 'nashville', 'munich', 'chicago']"), 'GIANT swapped');
  assert.ok(src.includes("const VGIANT = ['miami', 'boise', 'nashville', 'munich', 'chicago']"), 'VGIANT swapped');
  assert.ok(src.includes("['miami', 'boise', 'nashville', 'munich', 'chicago', 'vegas', 'oakland', 'portland', 'reno']"), 'allNine swapped');
  assert.ok(src.includes("const SERVERS = ['miami', 'atlanta'"), 'SERVERS family intact (atlanta stays, VSRV-env-restorable)');
  assert.ok(src.includes("'nashville', 'chicago'") || src.includes(", 'nashville'"), 'PRIO keeps nashville');
  const html = fs.readFileSync(path.join(root, 'config.html'), 'utf8');
  assert.ok(html.includes("['nashville','Nashville'"), 'config card: Nashville');
  assert.ok(!html.includes("['atlanta','Atlanta'"), 'config card: Atlanta gone');
});

test('514 VPOOL: /_vpool live-dump route (save-format, junk-filtered)', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(src.includes("if (p === '/_vpool')"), 'route present');
  assert.ok(src.includes('sessionProof: v.sessionProof || 0'), 'save-format fields');
  assert.ok(src.includes('if (v.ms > 5500) continue;'), 'slow-node filter (vidyVSave policy)');
  assert.ok(src.includes('n: Object.keys(nodes).length, pool: POOL.length'), 'counters for bake-gate');
});

test('514 VER: version + BUILD_ID', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(/const VERSION = '1\.34\.\d+'/.test(src), 'version line (★ v515-থেকে-নমনীয়)');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const srvVer = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  assert.ok(srvVer, 'VERSION parseable');
  assert.strictEqual(pkg.version, srvVer, 'package.json mirrors server VERSION');
  const bi = fs.readFileSync(path.join(root, 'BUILD_ID'), 'utf8');
  assert.ok(/nashville/.test(bi), 'BUILD_ID records nashville line (★ v515-থেকে-ফ্লেক্সিবল)');
  const pkgDeps = Object.keys(pkg.dependencies || {});
  assert.deepStrictEqual(pkgDeps.sort(), ['express', 'undici'], 'build stays pure-express-undici (no build-time space bomb)');
});
