// audit-519 — Nashville DASH (.mpd) pipeline + Soapbox slash-form (ইউজার: "Nashville toh play hoi na...
// moviebox er moto token lagte pare, soapbox ta o Dekho"):
// প্রমাণ-চেইন: warmsquare /fine/<tok> → 302 → সাইনড .mpd; আগে পুরো vh-পাইপলাইন #EXTM3U-শর্তে .mpd ফেলে দিত
// (vhg: serveFail=4/serveOk=1, remintNo=4) ⇒ serveFail-302-direct ⇒ ডিভাইস 403। Soapbox: কোলন-ফরম্যাটে ২-কার্ড,
// Stremio-স্ল্যাশ-ফরম্যাটে ০ (লাইভ-মাপা)।
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

function extractFn(name) {
  let i = src.indexOf('function ' + name);
  const ai = src.indexOf('async function ' + name);
  if (ai >= 0 && (i < 0 || ai < i)) i = ai;
  assert.ok(i >= 0, 'fn পাওয়া-যায়নি: ' + name);
  let depth = 0, j = -1, started = false;
  for (let k = i; k < src.length; k++) {
    if (src[k] === '{') { depth++; started = true; }
    else if (src[k] === '}') { depth--; if (started && !depth) { j = k + 1; break; } }
  }
  return src.slice(i, j);
}

function buildEnv() {
  const sandbox = { URL, URLSearchParams, console, Buffer, Promise, Date, JSON, RegExp, String };
  vm.createContext(sandbox);
  vm.runInContext(extractFn('vhSegRelay'), sandbox);
  vm.runInContext(extractFn('vhBodyOk'), sandbox);
  vm.runInContext(extractFn('vhIsDash'), sandbox);
  return sandbox;
}

test('519 BODY-OK: HLS-ও MPD-ও গ্রহণ, অন্য-সব-বাদ', () => {
  const s = buildEnv();
  assert.strictEqual(vm.runInContext(`vhBodyOk('#EXTM3U\\nseg')`, s), true, 'HLS গ্রহণ');
  assert.strictEqual(vm.runInContext(`vhBodyOk('<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash">')`, s), true, 'DASH .mpd গ্রহণ');
  assert.strictEqual(vm.runInContext(`vhBodyOk('<html>403 openresty</html>')`, s), false, '403-পাতা বাদ');
  assert.strictEqual(vm.runInContext(`vhBodyOk('')`, s), false, 'খালি বাদ');
});

test('519 DASH-REWRITE: warmsquare-URL→/vhs/, অন্য-CDN-অক্ষত', async () => {
  const s = buildEnv();
  vm.runInContext(extractFn('vhRewrite'), s);
  // vhSegNeedsRelay-প্রকৃত-ফাংশন-দরকার (DASH-branch-এ-ডাকে-না, কিন্তু সংজ্ঞা-থাকা-ভালো)
  vm.runInContext(extractFn('vhSegNeedsRelay'), s);
  const mpd = `<?xml version="1.0"?><MPD><Period>
  <BaseURL>https://sun1.warmsquare.top/fine/</BaseURL>
  <SegmentURL media="https://sun1.warmsquare.top/fine/segTok1" mediaRange="0-1000"/>
  <SegmentURL media="https://darkflare.top/vd/tok/seg-1.m4s"/>
  <Initialization sourceURL="https://sun2.warmsquare.top/fine/initTok"/>
</Period></MPD>`;
  const out = await vm.runInContext(`vhRewrite(${JSON.stringify(mpd)}, 'https://sun1.warmsquare.top/fine/x', 'https://own.example')`, s);
  assert.ok(out.includes('/vhs/'), 'warmsquare → /vhs/ রিলে');
  assert.ok(out.includes('https://own.example/vhs/'), 'relayed URL আমাদের origin-এ (vhSegRelay)');
  assert.ok(out.includes('https://darkflare.top/vd/tok/seg-1.m4s'), 'CDN সরাসরি-অক্ষত (থ্রটল-শিকার শিক্ষা)');
  assert.ok(!/https?:\/\/[^"']*\bwarmsquare/.test(out.replace(/\/vhs\/[A-Za-z0-9_=-]+/g, '')), 'raw warmsquare নেই');
});

test('520 DASH-BASEURL: relative BaseURL → /vhd/ ডিরেক্টরি-রিলে (লাইভ-MPD-মাপা)', async () => {
  const s = buildEnv();
  vm.runInContext(extractFn('vhRewrite'), s);
  vm.runInContext(extractFn('vhSegNeedsRelay'), s);
  const mpd = `<?xml?><MPD><BaseURL>/fine/p/tokA/</BaseURL>
  <SegmentTemplate initialization="10.1102341/init.webm?hu=1" media="10.1102341/$Number$.webm?hc=2" startNumber="1"/>
  <BaseURL>https://darkcdn.example/dir/</BaseURL></MPD>`;
  const out = await vm.runInContext(`vhRewrite(${JSON.stringify(mpd)}, 'https://sun1.warmsquare.top/fine/ma9y_sig.mpd?s=s1', 'https://own.example')`, s);
  assert.ok(out.includes('/vhd/'), 'warmsquare BaseURL → /vhd/');
  assert.ok(out.includes('https://own.example/vhd/'), 'আমাদের-origin-প্রিফিক্স');
  assert.ok(out.includes('/fine/p/tokA/'), 'পথ-অক্ষত (b64-root-পরে)');
  assert.ok(out.includes('https://darkcdn.example/dir/'), 'নন-warmsquare BaseURL অক্ষত');
  assert.ok(out.includes('10.1102341/$Number$.webm'), 'টেমপ্লেট-অক্ষত (ডিভাইস-সাবস্টিটিউট-করবে)');
});
test('519 HLS-অক্ষত: m3u8-বডিতে-আগের-মতো (v515-আচরণ)', async () => {
  const s = buildEnv();
  vm.runInContext(extractFn('vhRewrite'), s);
  vm.runInContext(extractFn('vhSegNeedsRelay'), s);
  const body = '#EXTM3U\n#EXTINF:6,\nhttps://sun1.warmsquare.top/fine/segTok2\n';
  const out = await vm.runInContext(`vhRewrite(${JSON.stringify(body)}, 'https://sun1.warmsquare.top/fine/x', 'https://own.example')`, s);
  assert.ok(out.includes('/vhs/'), 'HLS-মিডিয়ার-warmsquare-সেগ → /vhs/');
});

test('519 SRC: dash content-type + soapbox slash-routes', () => {
  assert.ok(src.includes(`vhIsDash(out) ? 'application/dash+xml' : 'application/vnd.apple.mpegurl'`), 'content-type দুই-ফরম্যাটে');
  assert.ok(src.includes('trimz(?:%3A|:)'), 'stream slash-form রেজেক্স');
  assert.ok(src.includes('/meta\/series\/trimz(?:%3A|:)') || src.includes('/meta/series/trimz(?:%3A|:)') || /\/meta\\\/series\\\/trimz\(%3A\|:\)/.test(src) || src.includes('meta/series/trimz(?:%3A|:)' ) || src.includes('meta\\/series\\/trimz(?:%3A|:)'), 'meta slash-form রেজেক্স');
  assert.ok(src.includes('if (!key || !body || !vhBodyOk(body)) return;'), 'vhCachePut MPD গ্রহণ');
  assert.ok(src.includes("racePool(target, 10, 8000, _sk2, b => vhBodyOk(b), hdr)"), 'pool-accept MPD গ্রহণ');
  assert.ok(src.includes('function vhDirServe'), '/vhd/ ডিরেক্টরি-রিলে (vhsServe পুনঃব্যবহার)');
  assert.ok(src.includes('if (vhdR) return vhDirServe(req, res, vhdR[1], vhdR[2]);'), '/vhd/ রুট-সংযুক্ত');
  assert.ok((src.match(/vhIsDash\(out\)/g) || []).length >= 2, 'content-type দুই-serve-পথেই');
});

test('519 VER: version-mirror + bake অক্ষত', () => {
  const srvVer = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  assert.ok(srvVer, 'VERSION parseable');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, srvVer, 'package.json mirrors server VERSION');
  const vpool = JSON.parse(fs.readFileSync(path.join(root, 'vidy_px_verified.json'), 'utf8'));
  assert.ok(Object.keys(vpool).length >= 225, 'bake নোড ≥225');
});
