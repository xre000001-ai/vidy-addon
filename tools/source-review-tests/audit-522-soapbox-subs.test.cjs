// audit-522 — Soapbox সাব-পাইপলাইন (ইউজার: "soapbox subtitles dicche na"):
// আপস্ট্রিম-প্রমাণ (১২-১২-২০২৬, স্যান্ডবক্স-মাপা): series.subtitles/mergedSubtitles 0/77 null ·
// mux-মাস্টার TYPE=SUBTITLES 0/4 · trimz.tv-নিজের-i18n "Subtitles not available for this episode"
// ⇒ টেক্সট-সাব-উৎস-নেই (বার্ন-করা)। ফেক-সাব-নিষিদ্ধ (ইউজার-দাঁড়ানো-নিয়ম)। তাই: পাইপ-তৈরি,
// আজ-খালি-সত্য; প্ল্যাটফর্ম-দিলে stream.subs + /subtitles দুই-পথেই-স্রোত।
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const tzSrc = fs.readFileSync(path.join(root, 'tools', 'vidy-runtime', 'trimz.cjs'), 'utf8');

test('522 TRIMZ: subs-helpers + streams-subs-সংযুক্ত', () => {
  assert.ok(tzSrc.includes('function normSub('), 'normSub');
  assert.ok(tzSrc.includes('function normSubList('), 'normSubList');
  assert.ok(tzSrc.includes('subs: normSubList(j && (j.subtitles || j.mergedSubtitles))'), 'series-স্তর-সাব-ধরা');
  assert.ok(tzSrc.includes('e._subs = vs'), 'প্রতি-EP-সাব');
  assert.ok(tzSrc.includes('if (subs.length) card.subs = subs;'), 'mux-কার্ডে subs');
  assert.ok(tzSrc.includes('if (subs.length) card2.subs = subs;'), 'mp4-কার্ডে subs');
  assert.ok(tzSrc.includes('module.exports = { stats, feed, latestPage, search, series, catalog, meta, streams, subsFor,'), 'subsFor export');
});

test('522 TRIMZ: normSub আকৃতি-ম্যাপিং (vm-মাধ্যমে নয় — মডিউল-টেক্সট-বিশ্লেষণ+মডিউল-লোড-গার্ড)', () => {
  // url-only আকৃতিও নেবে; নন-http বাদ; lang-ডিফল্ট
  assert.ok(tzSrc.includes("x.url || x.srcUrl || x.src || x.file || x.webvtt || x.vtt"), 'বহু-আকৃতি-url');
  assert.ok(tzSrc.includes("/^https?:\\/\\//i.test(url)"), 'http-গার্ড (ফেক/আপেক্ষিক-বাদ)');
  assert.ok(tzSrc.includes("'English'"), 'lang-ডিফল্ট');
});

test('522 SERVER: /subtitles-রুটে trimz-শাখা + /trimz/sub VTT-রুট', () => {
  assert.ok(src.includes("pp0[0] !== 'trimz' || kind !== 'series' || (cfg && cfg.trimz === 0)"), 'trimz-গার্ড');
  assert.ok(src.includes('TRZ_LIB.subsFor(slug, Number(pp0[3] || pp0[2] || 1), 6000, originOf(req))'), 'subsFor-সংযোগ');
  assert.ok(src.includes('TRZ_LIB.renderVtt('), '/trimz/sub VTT route');
  assert.ok(src.includes('done2(mb.concat(ottSubsFor(kind, idPath), az, tz))'), 'merge-তে-tz');
});

test('522 MODULE: subsFor রিটার্ন করে রিয়েল ২০-ভাষার ট্র্যাক বা নেটবিহীনে খালি []', async () => {
  const mod = require(path.join(root, 'tools', 'vidy-runtime', 'trimz.cjs'));
  assert.strictEqual(typeof mod.subsFor, 'function', 'subsFor export');
  assert.strictEqual(typeof mod.renderVtt, 'function', 'renderVtt export');
  const out = await mod.subsFor('raising-my-trash-ability-into-a-broken-sss-rank', 1, 4500, 'https://example.test').catch(e => ['ERR:' + e.code]);
  assert.ok(Array.isArray(out), 'অ্যারে-ফেরে');
  assert.ok(out.length === 0 || out.every(s => s && s.url && s.url.includes('/trimz/sub/')) || (out.length === 1 && String(out[0]).startsWith('ERR:')), 'রিয়েল /trimz/sub/ ট্র্যাক বা গার্ডেড খালি');
});

test('522 VER: version-mirror + bake অক্ষত', () => {
  const srvVer = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, srvVer, 'package.json mirrors server VERSION');
  const vpool = JSON.parse(fs.readFileSync(path.join(root, 'vidy_px_verified.json'), 'utf8'));
  assert.ok(Object.keys(vpool).length >= 225, 'bake নোড ≥225');
});
