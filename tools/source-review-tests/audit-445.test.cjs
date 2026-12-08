// v1.34.445 — Vidsrc chain rebuild (leku-verified Dec-2026 protocol) + mm title-coverage
// wiring + junk sweep guard.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const serverSrc = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));

test('445 version pin', () => {
  // version-agnostic (v1.34.446): every bump re-pins package.json + server VERSION together
  assert.match(pkgJson.version, /^1\.34\.\d+$/);
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
});

test('445 vsp: multi-host via vidsrc.domains directory (vidsrc.sh primary)', () => {
  assert.ok(serverSrc.includes("const VSP_HOSTS_DEF = ['https://vidsrc.sh', 'https://vidsrc.ir', 'https://vidsrc2.ru']"),
    'official active hosts, primary first');
  assert.ok(serverSrc.includes("fetch('https://vidsrc.domains/'"), 'directory refresh source');
  assert.ok(serverSrc.includes('data-val="(https:\\/\\/[^"]+)"'), '#domains data-val parser');
  assert.ok(serverSrc.includes('function vspDirRefresh('), 'refresh fn');
  assert.ok(serverSrc.includes('vspDirRefresh(true)'), 'boot refresh scheduled');
  // dead hardcode must be gone from the chain (relay fallback still allowed once)
  assert.ok(!serverSrc.includes("const emb = 'https://vidsrc.ir/embed/'"), 'chain no longer pinned to vidsrc.ir');
});

test('445 vsp: vs_src.php primary + season/episode params (s/e dropped)', () => {
  assert.ok(serverSrc.includes("'/vs_src.php?type=' + type + '&id=' + tmdbId + tvP"), 'direct vs_src step');
  assert.ok(serverSrc.includes("'&season=' + (s || 1) + '&episode=' + (e || 1)"), 'correct TV param names');
  assert.ok(!serverSrc.includes('const tvq ='), 'old s/e tvq removed');
  // data-api embed path kept as fallback
  assert.ok(serverSrc.includes('data-api="([^"]+)"'), 'embed data-api fallback kept');
});

test('445 vsp: metaApi → pool host replace (rotating stream_urls host)', () => {
  assert.ok(serverSrc.includes('cfg.metaApi'), 'metaApi step present');
  assert.ok(serverSrc.includes('stream_urls_api_host'), 'pool host field read');
  assert.ok(serverSrc.includes('apiU.host = pool'), 'netloc replaced with pool host');
  assert.ok(serverSrc.includes("throw new Error('api-host-none')"), 'relative apiBase without pool fails cleanly');
});

test('445 vsp: playerUrl abs/rel + permissive CONFIG + apiToken gate', () => {
  assert.ok(serverSrc.includes("if (!/^https?:\\/\\//.test(purl))"), 'absolute playerUrl handled');
  assert.ok(serverSrc.includes('window\\.CONFIG\\s*=\\s*'), 'whitespace-tolerant CONFIG regex');
  assert.ok(serverSrc.includes('<\\/script>'), 'CONFIG regex anchored at script end');
  assert.ok(serverSrc.includes('if (!cfg.apiToken)'), 'gate = missing apiToken (not just turnstile flag)');
  // window hygiene: our own deadline never poisons pool/direct-cool
  assert.ok(serverSrc.includes("if (dm === 'vsp-window') throw de;"), 'dir-cool skipped on window');
  assert.ok(serverSrc.includes("else if (/^vsp-window$/.test(String(pe && pe.message)))"), 'proxy mark skipped on window');
});

test('445 vsp: relay carries chain ref (landing origin) with legacy fallback', () => {
  assert.ok(serverSrc.includes("const ref = ent.ref || 'https://vidsrc.ir/';"), 'relay ref from chain, legacy fallback');
  assert.ok(serverSrc.includes('ent.ref = r.ref || ent.ref'), 'vspStreams stores ref');
  assert.ok(serverSrc.includes('if (rr.ref) ent.ref = rr.ref;'), 'relay re-chain refreshes ref');
  assert.ok(serverSrc.includes("ref: rr.ref || ''"), 'memo carries ref');
});

test('445 mm: five independent providers + index mirrors wired in mmStreams', () => {
  const a = serverSrc.indexOf('async function mmStreams');
  const b = serverSrc.indexOf('async function mmHub4K', a) > 0
    ? serverSrc.indexOf('async function mmHub4K', a) : a + 6000;
  assert.ok(a > 0, 'mmStreams found');
  const slice = serverSrc.slice(a, b);
  for (const call of ['mmVidbolt(', 'mmOrionMovie(', 'mmNova(', 'mmHub4K(', 'mmVidrift(', 'woSubs(']) {
    assert.ok(slice.includes(call), `mmStreams wires ${call}`);
  }
  // index has mirrors (github raw → githack → jsdelivr)
  const fi = serverSrc.indexOf('function mmFetchIndex');
  assert.ok(fi > 0);
  const fslice = serverSrc.slice(fi, fi + 1200);
  assert.ok(fslice.includes('raw.githack.com'), 'githack mirror');
  assert.ok(fslice.includes('cdn.jsdelivr.net'), 'jsdelivr mirror');
  // hub identity check: page must carry the tmdb id
  assert.ok(serverSrc.includes("(?:movie/|id=|tmdb[=/])' + String(tmdbId)"), 'hub4k identity guard');
});

test('445 mm: hub4k name/year raced into its window (slow TMDB cannot burn the harvest)', () => {
  const a = serverSrc.indexOf('async function mmHub4K');
  assert.ok(a > 0);
  const slice = serverSrc.slice(a, a + 2500);
  assert.ok(slice.includes("Promise.race([nameForTmdb(tmdbId, 'movie')"), 'name raced');
  assert.ok(slice.includes("Promise.race([yearForTmdb(tmdbId, 'movie')"), 'year raced');
  assert.ok(slice.includes('Math.max(2000, Math.min(9000,'), 'hub window left() kept');
});

test('445 junk sweep: removed dead helpers stay removed', () => {
  const gone = ['mmFirstVar', 'vidySession', 'vpxLeftReal', 'srcPoolKeys', 'srvHash', 'vidyIsMine',
    'hedge2', 'pathGet', 'mlsGdPost', 'dtShPrefetch', 'dtProbeHls', 'mmServersLive', 'hmMarkDead',
    'mlbdPick', 'm4hWrap', 'm4pWrap', 'dvOfDesc', 'probeAny', 'vidySegOk', 'nexTrace',
    'cardGateFilter', 'cardGateProbe', 'rtHlsWarm', 'cgProbeOne', 'cgKey', 'cgSrc', 'mmHost',
    'mmHostDead', 'mmHostMark', 'mmDnsLive', 'vpxCap', 'MM_HC_DNS', 'M4U_BASE', 'CG_OK', 'vplayKill'];
  for (const n of gone) {
    assert.ok(!serverSrc.includes(`function ${n}(`), `function ${n} must stay removed`);
  }
  // generic guard: no function definition is unreferenced (name appears only at its def)
  const defs = [...serverSrc.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)].map(m => m[1]);
  assert.ok(defs.length > 300, 'sanity: function scan sees the file');
  for (const n of defs) {
    const occ = (serverSrc.match(new RegExp('\\b' + n + '\\b', 'g')) || []).length;
    assert.ok(occ >= 2, `unreferenced function: ${n}`);
  }
});
