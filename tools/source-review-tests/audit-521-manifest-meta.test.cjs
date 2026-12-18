// audit-521 — প্লেইন-manifestে trimz-meta ঘোষণা (ইউজার: "soapbox metadata dicche na"):
// লাইভ-v520-মাপা: resources = [catalog, {meta:tv only}, stream, subtitles] — meta:series(trimz) নেই-ই ⇒
// Stremio Soapbox-ডিটেইল/EP-তালিকা-আসে-না। cfgged-শাখায়-ছিল, প্লেইন-ইনস্টল-URL-এ-নেই।
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('521 MANIFEST: trimz-meta ঘোষণা প্লেইন ও cfgged দুই-শাখায় (consolidated series meta)', () => {
  assert.ok(src.includes("if (cfg.trimz !== 0) customSeriesPrefixes.push('trimz');"), 'trimz in customSeriesPrefixes');
  assert.ok(src.includes("{ name: 'meta', types: ['series'], idPrefixes: customSeriesPrefixes }"), 'consolidated series meta resource');
});

test('521 MANIFEST: cfgged-নন-tv-শাখায়-ও trimz-meta', () => {
  assert.ok(src.includes("idPrefixes: ['tt', 'tmdb', 'trimz']"), 'cfgged stream includes trimz');
});

test('521 VER: version-mirror + bake অক্ষত', () => {
  const srvVer = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, srvVer, 'package.json mirrors server VERSION');
  const vpool = JSON.parse(fs.readFileSync(path.join(root, 'vidy_px_verified.json'), 'utf8'));
  assert.ok(Object.keys(vpool).length >= 225, 'bake নোড ≥225');
});
