const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('525 EDGE BUDGET + VIDY HEDGE: tight defaults inside 11.6s BeamUp limit', () => {
  assert.ok(src.includes("if (!process.env.SDL) process.env.SDL = '10700'"), 'SDL=10700 default');
  assert.ok(src.includes("if (!process.env.FGCUT) process.env.FGCUT = '10150'"), 'FGCUT=10150 default');
  assert.ok(src.includes("if (!process.env.VPICK) process.env.VPICK = '8600'"), 'VPICK=8600 default');
  assert.ok(src.includes("if (!process.env.PXVTO) process.env.PXVTO = '4400'"), 'PXVTO=4400 default');
  assert.ok(src.includes("Number(process.env.VMETA_IM_MS)) || 450"), 'vidyMetaQ bounded 450ms');
});

test('525 DASH PREFETCH: vhsDashNextUrls + vhsDashPrefetchFromMpd resolve sequential WebM/m4s segments', () => {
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
    ]
  );
  assert.deepEqual(
    ctx.vhsDashNextUrls('https://sun1.warmsquare.top/fine/p/tok/10.1102341/3.webm?hu=abc'),
    [
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/4.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/5.webm?hu=abc',
      'https://sun1.warmsquare.top/fine/p/tok/10.1102341/6.webm?hu=abc',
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
  ]);
});

test('525 HUANGGUO + SIBLING ADDONS: hg catalog/meta/stream/subtitles + trimz subtitles wired', () => {
  assert.ok(src.includes("id: 'huangguo', name: 'Huangguo Drama'"), 'manifest declares Huangguo Drama catalog');
  assert.ok(src.includes("{ name: 'meta', types: ['series'], idPrefixes: ['hg'] }"), 'manifest declares hg meta');
  assert.ok(src.includes("{ name: 'subtitles', types: ['series'], idPrefixes: ['hg'] }"), 'manifest declares hg subtitles');
  assert.ok(src.includes("idPrefixes: ['tt', 'tmdb', 'trimz']"), 'cfgged subtitles includes trimz');
  assert.ok(src.includes('catalog/series/huangguo'), 'huangguo catalog proxy route');
  assert.ok(src.includes('hg(?:%3A|:)'), 'hg meta/stream proxy route');
  assert.ok(src.includes("pp0[0] === 'hg'"), 'hg subtitles proxy branch');
});
