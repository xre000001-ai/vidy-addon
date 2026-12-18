/* v1.34.515 — nashville-play-ফিক্স (ইউজার: "Nashville play hoi na… kibave dile play hoi… time nie"): 
   warmsquare extension-less প্লেলিস্ট/সেগমেন্ট এখন /vh/+/vhs/ রিলে-হয় — আসল-ফাংশনে-আচরণ-টেস্ট (vm-extract)। */
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..', '..');

function extractFn(name) {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  let i = src.indexOf('function ' + name);
  // async ঘোষণা হলে 'async ' শব্দটাও স্লাইসে ধরতে হবে (নইলে await-বাইরে-পড়ে SyntaxError)
  const ai = src.indexOf('async function ' + name);
  if (ai >= 0 && (i < 0 || ai < i || i === ai + 6)) i = ai;
  assert.ok(i > 0, name + ' found in server.js');
  // ব্রেস-ব্যালেন্স-স্লাইস
  let depth = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (!depth) { j = k + 1; break; } }
  }
  return src.slice(i, j);
}

function buildEnv() {
  const sandbox = {
    URL, URLSearchParams, console, Buffer,
    TextEncoder, TextDecoder, fetch: () => Promise.resolve({}),
    VHS_NEXT: new Map(),
    setTimeout, clearTimeout, Date, JSON, RegExp, String, Promise
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFn('vhRelay'), sandbox);
  vm.runInContext(extractFn('vhSegRelay'), sandbox);
  vm.runInContext(extractFn('vhIsVidy'), sandbox);
  vm.runInContext(extractFn('vhSegNeedsRelay'), sandbox);
  vm.runInContext(extractFn('vhRewrite'), sandbox);
  vm.runInContext(extractFn('vhIsDash'), sandbox); // ★ v1.34.519: vhRewrite-এর DASH-গার্ড
  return sandbox;
}

const ORIGIN = 'https://phoenix.example';
const NA_PL = 'https://sun1.warmsquare.top/fine/ma9yIsUHLd1oEUKmveBRD9IIznTfdGVGW3FmSWZWSMyErynt_i8JdL2';

test('515 RELAY: vhIsVidy recognises nashville extension-less warmsquare playlist', () => {
  const s = buildEnv();
  assert.strictEqual(vm.runInContext(`vhIsVidy('${NA_PL}')`, s), true, 'warmsquare /fine/ → relay');
  assert.strictEqual(vm.runInContext(`vhIsVidy('https://goldenkite.top/vd/x.m3u8')`, s), true, 'goldenkite still relay');
  assert.strictEqual(vm.runInContext(`vhIsVidy('https://cdn.example/movie.m3u8')`, s), false, 'plain m3u8 non-vidy stays direct');
  assert.strictEqual(vm.runInContext(`vhIsVidy('https://cdn.example/file.mp4')`, s), false, 'non-m3u8 non-warmsquare stays direct');
});

test('515 RELAY: master playlist — extension-less warmsquare variants get /vh/', async () => {
  const s = buildEnv();
  const master = ['#EXTM3U', '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080', NA_PL + '?v=2', '#EXT-X-STREAM-INF:BANDWIDTH=900000', 'https://sun2.warmsquare.top/fine/secondToken'].join('\n');
  const out = await vm.runInContext(`vhRewrite(${JSON.stringify(master)}, '${NA_PL}', '${ORIGIN}')`, s);
  assert.ok(out.includes(ORIGIN + '/vh/'), 'variants wrapped via /vh/');
  assert.ok(!out.includes('sun1.warmsquare.top/fine/ma9y'), 'raw nashville variant gone from master body');
});

test('515 RELAY: media playlist — warmsquare segments get /vhs/ (extension-less সহ)', async () => {
  const s = buildEnv();
  const media = ['#EXTM3U', '#EXT-X-TARGETDURATION:6', '#EXTINF:6.0,', 'https://sun1.warmsquare.top/fine/segOneToken', '#EXTINF:6.0,', 'https://sun1.warmsquare.top/seg/abc.m3u8'].join('\n');
  const out = await vm.runInContext(`vhRewrite(${JSON.stringify(media)}, '${NA_PL}', '${ORIGIN}')`, s);
  assert.ok(out.includes('/vhs/'), 'segments relayed via /vhs/');
  assert.ok(!/^\s*https:\/\/sun1\.warmsquare\.top\/fine\/segOneToken$/m.test(out), 'raw extension-less segment gone');
});

test('515 RELAY: goldenkite/miami untouched — segments stay direct (kisu break na hoi)', async () => {
  const s = buildEnv();
  const media = ['#EXTM3U', '#EXTINF:6.0,', 'https://rapidbrook.top/hls/abc.ts'].join('\n');
  const out = await vm.runInContext(`vhRewrite(${JSON.stringify(media)}, 'https://goldenkite.top/vd/x.m3u8', '${ORIGIN}')`, s);
  assert.ok(out.includes('rapidbrook.top/hls/abc.ts'), 'non-warmsquare segment stays direct (206-with-Referer path)');
  assert.ok(!out.includes('/vhs/'), 'no relay introduced for goldenkite-family');
});

test('515 RELAY: vhSegNeedsRelay — warmsquare target true, goldenkite false', async () => {
  const s = buildEnv();
  assert.strictEqual(await vm.runInContext(`vhSegNeedsRelay('${NA_PL}')`, s), true, 'nashville target → segment relay');
  assert.strictEqual(await vm.runInContext(`vhSegNeedsRelay('https://goldenkite.top/vd/x.m3u8')`, s), false, 'goldenkite segments direct');
});

test('515 VER: version/deps/BUILD_ID + hot-lists intact', () => {
  const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.ok(/const VERSION = '1\.34\.\d+'/.test(src), 'version line (★ v517-থেকে-নমনীয়)');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const srvVer = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  assert.strictEqual(pkg.version, srvVer, 'package.json mirrors server VERSION');
  assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['express', 'undici'], 'pure build deps');
  const bi = fs.readFileSync(path.join(root, 'BUILD_ID'), 'utf8');
  assert.ok(/nashville-warmsquare-extensionless-relay/.test(bi), 'BUILD_ID records nashville fix');
  assert.ok(/bake=vidy_px_verified\.json n=229/.test(bi), 'BUILD_ID records pool bake (no-reset)');
  assert.ok(src.includes("miami,boise,phoenix,seattle,nashville,austin,chicago,vegas,oakland,portland,reno,munich,berlin,delhi,paris,dallas"), 'nashville & 16-server hot-list intact');
});
