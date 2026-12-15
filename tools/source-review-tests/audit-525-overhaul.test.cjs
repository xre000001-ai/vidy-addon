const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('526 EDGE BUDGET + VIDY HEDGE: full 11.55s BeamUp window without early cutoff', () => {
  assert.ok(src.includes("if (!process.env.SDL) process.env.SDL = '11550'"), 'SDL=11550 default');
  assert.ok(src.includes("if (!process.env.FGCUT) process.env.FGCUT = '11250'"), 'FGCUT=11250 default');
  assert.ok(src.includes("if (!process.env.VPICK) process.env.VPICK = '10200'"), 'VPICK=10200 default');
  assert.ok(src.includes("if (!process.env.PXVTO) process.env.PXVTO = '4300'"), 'PXVTO=4300 default');
  assert.ok(src.includes("Number(process.env.VMETA_IM_MS)) || 450"), 'vidyMetaQ bounded 450ms');
  assert.ok(src.includes("process.env.HD_BASE || 'https://new18.hdhub4u.cl'"), 'HD_BASE updated to new18');
  assert.ok(src.includes("pingora\\.fyi"), 'pingora Origin header fix present');
  assert.ok(src.includes("process.env.OTTWS = '10500'"), 'AsianTV window 10500');
});

test('526 DASH PREFETCH: vhsDashNextUrls + vhsDashPrefetchFromMpd resolve 4 sequential WebM/m4s segments', () => {
  const s0 = src.indexOf('const VHS_AFF = new Map();');
  const s1 = src.indexOf('function vhSegBufOk', s0);
  const ctx = {
    Map, Set, URL, Date, Math, Buffer, Number, String, Array, Object,
    vhsFetchViaNodes: async () => null,
    VHS_NEXT: new Map(),
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(s0, s1), ctx);
  assert.deepEqual(
    ctx.vhsDashNextUrls('https://sun1.warmsquare.top/fine/p/tok/10.1102341/init.webm?hu=abc'),
    [
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/1.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/2.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/3.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/4.webm?hu=abc',
    ]
  );
  assert.deepEqual(
    ctx.vhsDashNextUrls('https://sun1.warmsquare.top/fine/p/tok/10.1102341/3.webm?hu=abc'),
    [
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/4.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/5.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/6.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/7.webm?hu=abc',
    ]
  );
  const prefetched = [];
  ctx.vhsPrefetchUrls = (urls) => prefetched.push(...urls);
  ctx.vhsDashPrefetchFromMpd(
    '<MPD><Period><BaseURL>/fine/p/tok/</BaseURL><AdaptationSet><Representation id="320"/><SegmentTemplate initialization="$RepresentationID$/init.webm" media="$RepresentationID$/$Number$.webm"/></AdaptationSet></Period></MPD>',
    'https://sun1.warmsquare.top/fine/p/tok/index.mpd'
  );
  assert.deepEqual(prefetched, [
    'https://sun1.warmsquare.top/fine/p/tok/320/init.webm',
    'https://sun1.warmsquare.top/fine/p/tok/320/1.webm',
    'https://sun1.warmsquare.top/fine/p/tok/320/2.webm',
    'https://sun1.warmsquare.top/fine/p/tok/320/3.webm',
    'https://sun1.warmsquare.top/fine/p/tok/320/4.webm',
  ]);
});

test('526 HUANGGUO + SIBLING ADDONS: dynamic hg catalog sync + img/m3u8 proxy + trimz subtitles wired', () => {
  assert.ok(src.includes("id: 'huangguo', name: 'Huangguo Drama'"), 'manifest declares Huangguo Drama catalog');
  assert.ok(src.includes('function hgSyncCats('), 'dynamic Huangguo catalog sync wired');
  assert.ok(src.includes("{ name: 'meta', types: ['series'], idPrefixes: ['hg'] }"), 'manifest declares hg meta');
  assert.ok(src.includes("{ name: 'subtitles', types: ['series'], idPrefixes: ['hg'] }"), 'manifest declares hg subtitles');
  assert.ok(src.includes("idPrefixes: ['tt', 'tmdb', 'trimz']"), 'cfgged subtitles includes trimz');
  assert.ok(src.includes('catalog/series/huangguo'), 'huangguo catalog proxy route');
  assert.ok(src.includes('hg(?:%3A|:)'), 'hg meta/stream proxy route');
  assert.ok(src.includes("pp0[0] === 'hg'"), 'hg subtitles proxy branch');
});
