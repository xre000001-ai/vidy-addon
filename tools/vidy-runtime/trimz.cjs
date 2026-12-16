/* v1.34.497: Trimz (trimz.tv) — নিজস্ব/UGC-শো-প্ল্যাটফর্ম (soapbox-API)।
   প্রোব-প্রমাণ (৪-১২-২০২৬): mux HLS `stream.mux.com/<pid>.m3u8` **রেফারার-ছাড়া-ই 200** (application/vnd.apple.mpegurl),
   cdn.trimz.co mp4-রেন্ডার **200 video/mp4 content-length সহ** ⇒ দুই-ই ইউজার-ডিভাইস-সরাসরি-প্লেয়াবল (রিলে-দরকার-নেই)।
   ক্যাটালগ = explore-feed (hero/trending/latest) + latest-paginate (hero/trending paginate-অসমর্থিত — API-৪০০) + /api/ms/search।
   স্ট্রিম = /api/ms/series/by-slug/<slug> → videos[] (order, muxPlaybackUrl, url-mp4, poster, durationSec)। */
'use strict';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const API = String(process.env.TRIMZ_API || 'https://api.trimz.tv').replace(/\/+$/, '');
const HEADERS = { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'en-US,en;q=0.8', Origin: 'https://trimz.tv', Referer: 'https://trimz.tv/' };
const FEED_TTL = 10 * 60 * 1000, SERIES_TTL = 30 * 60 * 1000, HEIGHT_TTL = 6 * 3600 * 1000;
const SUB_TTL = 30 * 60 * 1000;
const SUB_MAP_C = new Map(), SUB_FLIGHT = new Map();
const TRIMZ_LANGS = [
  { code: 'en', iso: 'eng' },
  { code: 'es', iso: 'spa' },
  { code: 'ar', iso: 'ara' },
  { code: 'hi', iso: 'hin' },
  { code: 'id', iso: 'ind' },
  { code: 'fr', iso: 'fra' },
  { code: 'de', iso: 'deu' },
  { code: 'it', iso: 'ita' },
  { code: 'ja', iso: 'jpn' },
  { code: 'ko', iso: 'kor' },
  { code: 'pt-BR', iso: 'por' },
  { code: 'ru', iso: 'rus' },
  { code: 'th', iso: 'tha' },
  { code: 'tr', iso: 'tur' },
  { code: 'vi', iso: 'vie' },
  { code: 'zh-CN', iso: 'zho' },
  { code: 'zh-TW', iso: 'zho' },
  { code: 'nl', iso: 'nld' },
  { code: 'pl', iso: 'pol' },
  { code: 'sv', iso: 'swe' },
];

function fmtVttTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const ss = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(ss).padStart(2, '0') + '.' + String(rem).padStart(3, '0');
}

async function fetchSubMap(projectId, lang, ms) {
  const pid = String(projectId || '').trim();
  const lng = String(lang || 'en').trim();
  if (!/^[a-z0-9-]+$/i.test(pid)) return null;
  const ck = pid + '|' + lng;
  const hit = SUB_MAP_C.get(ck);
  if (hit && Date.now() - hit.ts < SUB_TTL) return hit.map;
  const fl = SUB_FLIGHT.get(ck);
  if (fl) return fl;
  const p = (async () => {
    const j = await api('/api/ms/projects/' + encodeURIComponent(pid) + '/subtitles?language=' + encodeURIComponent(lng), Math.max(2500, ms || 5500));
    const raw = (j && j.subtitles && typeof j.subtitles === 'object') ? j.subtitles : null;
    if (raw) {
      _shr(SUB_MAP_C, 80);
      SUB_MAP_C.set(ck, { ts: Date.now(), map: raw });
    }
    return raw;
  })().finally(() => SUB_FLIGHT.delete(ck));
  SUB_FLIGHT.set(ck, p);
  return p;
}

async function renderVtt(projectId, shotId, lang, trimInSec, ms) {
  const map = await fetchSubMap(projectId, lang, ms).catch(() => null);
  const shot = map && map[shotId];
  const entry = shot && (shot[lang] || shot[Object.keys(shot)[0]]);
  const segs = entry && Array.isArray(entry.segments) ? entry.segments : [];
  if (!segs.length) return '';
  const offset = Math.max(0, Number(trimInSec) || 0);
  const lines = ['WEBVTT', ''];
  for (let i = 0; i < segs.length; i++) {
    const g = segs[i];
    if (!g || !g.text) continue;
    const a = Math.max(0, (Number(g.start_sec) || 0) - offset);
    const b = Math.max(a + 0.2, (Number(g.end_sec) || a + 1.5) - offset);
    lines.push(String(i + 1));
    lines.push(fmtVttTime(a) + ' --> ' + fmtVttTime(b));
    lines.push(String(g.text).replace(/\r?\n/g, ' ').trim());
    lines.push('');
  }
  return lines.join('\n');
}
function normSub(x) { // সাধারণ-আপস্ট্রিম-আকৃতি → Stremio-subs {id,url,lang}
  if (!x || typeof x !== 'object') return null;
  const url = String(x.url || x.srcUrl || x.src || x.file || x.webvtt || x.vtt || '');
  if (!/^https?:\/\//i.test(url)) return null;
  const lang = String(x.language || x.lang || x.srcLang || x.label || 'English').trim() || 'English';
  let id = String(x.id || x.trackId || ('tz-' + lang.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) + '-' + Math.abs(url.length * 31 + url.charCodeAt(0)) ));
  return { id: id.slice(0, 80), url: url, lang: lang.slice(0, 40) };
}
function normSubList(v) {
  let raw = null;
  if (Array.isArray(v)) raw = v;
  else if (v && typeof v === 'object') raw = v.tracks || v.captions || v.subtitles || (v.url ? [v] : null);
  if (!Array.isArray(raw)) return [];
  return raw.map(normSub).filter(Boolean);
}
// v1.34.498: trimz.tv-explore-পেজের-ক্যাটাগরি-চিপ (প্রোব-প্রমাণিত; genre=কাজ-করে — মাল্টিওয়ার্ড hyphen-রূপ-সহ)
// v1.34.499: API-genre-প্রমাণিত-নিষ্ক্রিয় (paginate genre=Action/Romance 30/30-মিল; feed-ভিন্নতা=রোটেশন-চার্ন) ⇒
//   ক্যাটাগরি = **কীওয়ার্ড-সার্চ-ইউনিয়ন** (কাজ-করা /api/ms/search-দিয়ে) — প্রতি-ক্যাটাগরি-সত্যিই-ভিন্ন-ফল।
const GENRES = [
  { n: 'Action', k: ['action', 'fight', 'battle'] }, { n: 'Adventure', k: ['adventure', 'quest', 'journey'] }, { n: 'Anime', k: ['anime', 'manga'] }, { n: 'CEO', k: ['ceo', 'billionaire', 'boss'] },
  { n: 'Comedy', k: ['comedy', 'funny'] }, { n: 'Drama', k: ['drama', 'affair', 'secret'] }, { n: 'Fantasy', k: ['fantasy', 'dragon', 'realm'] }, { n: 'Historical', k: ['historical', 'emperor', 'dynasty', 'ancient'] },
  { n: 'Horror', k: ['horror', 'haunted', 'scary'] }, { n: 'Isekai', k: ['isekai', 'reincarnated', 'transmigration'] }, { n: 'Live Action', k: ['live action', 'kdrama'] }, { n: 'Magic', k: ['magic', 'mage', 'wizard'] },
  { n: 'Mystery', k: ['mystery', 'detective', 'murder'] }, { n: 'Office', k: ['office', 'workplace', 'secretary'] }, { n: 'Romance', k: ['romance', 'love', 'heart'] }, { n: 'School', k: ['school', 'academy', 'student'] },
  { n: 'Sci-Fi', k: ['sci-fi', 'cyber', 'space', 'mech'] }, { n: 'Supernatural', k: ['supernatural', 'ghost', 'demon', 'spirit'] }, { n: 'Thriller', k: ['thriller', 'revenge', 'betrayal'] }, { n: 'Vampire', k: ['vampire', 'blood'] },
  { n: 'War', k: ['war', 'soldier', 'battlefield'] }, { n: 'Zombie', k: ['zombie', 'apocalypse', 'undead'] }
];
const GENRE_C = new Map(); // genre → {ts, items} (১০মিন)
async function genreBrowse(name, ms) {
  const g = GENRES.find(x => x.n.toLowerCase() === String(name || '').trim().toLowerCase());
  if (!g) return null;
  const c = GENRE_C.get(g.n); if (c && Date.now() - c.ts < FEED_TTL) return c.items;
  const qk = g.k.slice(0, 4);
  const lists = await Promise.all(qk.map(q => search(q, 24, ms).catch(() => [])));
  const seen = new Set(), items = [];
  for (const L of lists) for (const x of L) { if (seen.has(x.slug)) continue; seen.add(x.slug); items.push(x); if (items.length >= 60) break; }
  GENRE_C.set(g.n, { ts: Date.now(), items: items });
  if (GENRE_C.size > 30) GENRE_C.delete(GENRE_C.keys().next().value);
  return items;
}
const FEED_C = new Map(), SERIES_C = new Map(), HEIGHT_C = new Map();
const TRZ_ST = { feed: 0, feedHit: 0, page: 0, search: 0, series: 0, seriesHit: 0, eps: 0, cards: 0, err: 0 };
const FEED_FLIGHT = new Map(), SERIES_FLIGHT = new Map(); // v1.34.498: CPU/মেমরি-বার্স্ট-গার্ড
function stats() { return Object.assign({}, TRZ_ST); }
async function api(path, ms) {
  const r = await fetch(API + path, { headers: HEADERS, signal: AbortSignal.timeout(Math.max(2000, ms || 8000)) });
  if (!r.ok) throw new Error('trimz-' + r.status);
  return r.json();
}
function _shr(m, cap) { // v1.34.498: স্পষ্ট-ক্যাপ (আগের-ভগ্নাংশ-সেম্যান্টিক্স প্রতি-ইনসার্টে-ঝাড়ত)
  while (m.size > cap) m.delete(m.keys().next().value);
}
function normItem(it) {
  const slug = String((it && (it.slug || it.watch_slug)) || '').replace(/^\/+/, '');
  if (!slug) return null;
  return { slug: slug, name: String(it.localized_title || it.title || it.watch_title || slug).trim(), poster: String(it.poster_url || it.poster_16_9_url || it.titleless_poster_url || ''), desc: String(it.watch_summary || it.summary || '').slice(0, 300), eps: Number(it.episode_count || 0) || 0 };
}
async function feed(ms, genre) {
  const g = String(genre || '').toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 30);
  const ck = 'f|' + g;
  const c = FEED_C.get(ck); if (c && Date.now() - c.ts < FEED_TTL) { TRZ_ST.feedHit++; return c.v; }
  const fl = FEED_FLIGHT.get(ck); if (fl) return fl;
  TRZ_ST.feed++;
  const p = (async () => {
  const j = await api('/api/ms/explore-feed' + (g ? '?genre=' + encodeURIComponent(g) : ''), ms);
  const out = { sections: [], items: [] };
  for (const s of (j && j.sections) || []) {
    const items = ((s && s.items) || []).map(normItem).filter(Boolean);
    out.sections.push({ id: String(s.id || ''), title: String(s.title || ''), items: items, paginate: s.id === 'latest', nextOffset: Number(s.nextOffset || 0) || 0 });
    for (const x of items) if (!out.items.some(y => y.slug === x.slug)) out.items.push(x);
  }
  _shr(FEED_C, 40); FEED_C.set(ck, { ts: Date.now(), v: out });
  return out;
  })().finally(() => FEED_FLIGHT.delete(ck));
  FEED_FLIGHT.set(ck, p);
  return p;
}
async function latestPage(offset, limit, ms, genre) {
  TRZ_ST.page++;
  const j = await api('/api/ms/explore-feed/paginate?section_id=latest&offset=' + Math.max(0, offset | 0) + '&limit=' + Math.max(1, Math.min(60, limit || 30)) + (genre ? '&genre=' + encodeURIComponent(String(genre).toLowerCase().replace(/\s+/g, '-')) : ''), ms);
  return ((j && j.items) || []).map(normItem).filter(Boolean);
}
async function search(q, limit, ms) {
  TRZ_ST.search++;
  const j = await api('/api/ms/search?q=' + encodeURIComponent(String(q || '').trim().slice(0, 80)) + '&limit=' + Math.max(1, Math.min(50, limit || 30)), ms);
  return ((j && (j.items || j.results)) || []).map(normItem).filter(Boolean);
}
async function series(slug, ms) {
  const k = String(slug || '');
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(k)) throw new Error('trimz-bad-slug');
  const c = SERIES_C.get(k); if (c && Date.now() - c.ts < SERIES_TTL) { TRZ_ST.seriesHit++; return c.v; }
  const fl = SERIES_FLIGHT.get(k); if (fl) return fl;
  TRZ_ST.series++;
  const p = (async () => {
  const j = await api('/api/ms/series/by-slug/' + encodeURIComponent(k), ms);
  const videos = Array.isArray(j && j.videos) ? j.videos : [];
  const poster0 = videos.length && videos[0].poster ? String(videos[0].poster) : '';
  const eps0 = videos.map((v, i) => ({
    _o: Number.isFinite(Number(v.order)) ? Number(v.order) : i, // v1.34.499: order ০-বেসড (মাপা: 0..493) — Number(order||i+1)-এ order=0→falsy ⇒ E1-দুইবার, শেষ-EP-এক-কম
    shotId: String(v.shotId || ''), trimIn: Number(v.trimInSec || 0) || 0,
    mux: String(v.muxPlaybackUrl || ''), mp4: String(v.url || ''),
    poster: String(v.poster || ''), dur: Number(v.durationSec || 0) || 0
  })).filter(e => e.mux || e.mp4).sort((a, b) => (a._o - b._o));
  const eps = eps0.map((e, i) => { e.n = i + 1; return e; }); // পজিশনাল 1..N — ডুপ-নেই, শেষ-EP=N
  for (const v of videos) { const vs = normSubList(v.subtitles || v.mergedSubtitles); if (vs.length) { const _m = String(v.muxPlaybackUrl || v.url || ''); for (const e of eps) if (e.mux === _m || e.mp4 === _m) { e._subs = vs; break; } } } // ★ v1.34.522: প্রতি-EP-সাব
  TRZ_ST.eps += eps.length;
  const out = { slug: k, projectId: String((j && j.projectId) || ''), name: String((j && (j.localizedTitle || j.title)) || k), desc: String((j && (j.localizedSummary || j.summary)) || '').slice(0, 500), poster: poster0, views: Number((j && j.totalViews) || 0) || 0, eps: eps,
    subs: normSubList(j && (j.subtitles || j.mergedSubtitles)) }; // ★ v1.34.522: সিরিজ-স্তরের-সাব
  _shr(SERIES_C, 120); SERIES_C.set(k, { ts: Date.now(), v: out });
  return out;
  })().finally(() => SERIES_FLIGHT.delete(k));
  SERIES_FLIGHT.set(k, p);
  return p;
}
async function muxHeight(pid, ms) { // mux-মাস্টার RESOLUTION → সর্বোচ্চ-উচ্চতা (মাস্টার-ছোট ~2KB — সস্তা)
  const k = String(pid || '');
  const c = HEIGHT_C.get(k); if (c && (c.h > 0 ? Date.now() - c.ts < HEIGHT_TTL : Date.now() - c.ts < 60000)) return c.h; // v1.34.498: ব্যর্থ-প্রোব ৬০সে-নেগেটিভ-ক্যাশ
  const r = await fetch('https://stream.mux.com/' + encodeURIComponent(k) + '.m3u8', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(Math.max(1200, ms || 2400)) });
  if (!r.ok) throw new Error('mux-' + r.status);
  const t = await r.text();
  let h = 0;
  for (const m of t.matchAll(/RESOLUTION=(\d+)x(\d+)/gi)) h = Math.max(h, Number(m[2]) || 0);
  _shr(HEIGHT_C, 600); HEIGHT_C.set(k, { ts: Date.now(), h: h });
  return h;
}
async function catalog(q, skip, genre, ms) { // v1.34.499: ক্যাটাগরি-কীওয়ার্ড-ইউনিয়ন (API-genre-নিষ্ক্রিয়-প্রমাণিত)
  const S = Math.max(0, Number(skip) | 0);
  if (String(q || '').trim()) { const items = await search(q, 40, ms); return items.map(m2); }
  const gb = await genreBrowse(genre, ms).catch(() => null);
  if (gb && gb.length) { const st = Math.max(0, Number(skip) | 0); return gb.slice(st, st + 60).map(m2); } // skip = item-offset (Stremio-সেম্যান্টিক্স)
  if (S === 0) { const f = await feed(ms); return f.items.slice(0, 60).map(m2); }
  const items = await latestPage(S, 30, ms); // v1.34.499: skip = item-offset — ধারাবাহিক-গভীর-স্ক্রল
  return items.map(m2);
}
function m2(x) { return { id: 'trimz:' + x.slug, type: 'series', name: x.name, poster: x.poster || undefined, background: x.poster || undefined, description: x.desc || undefined, posterShape: 'regular', releaseInfo: x.eps ? x.eps + ' eps' : undefined }; } /* v1.34.501: ক্যাটালগ-কভার = মূল-পোস্টার */
function posterFor(slug) { // v1.34.501: ফিড-ক্যাশ-থেকে-সিরিজের-মূল-পোস্টার (meta-ব্যাকগ্রাউন্ড/কভার = মূল-পোস্টার — ইউজার)
  const k = String(slug || '');
  for (const [, v] of FEED_C) { try { for (const it of ((v && v.v && v.v.items) || [])) if (it.slug === k) return it.poster || ''; } catch (_) { } }
  return '';
}
async function meta(slug, ms) {
  const s = await series(slug, ms);
  const _mainPoster = posterFor(s.slug) || s.poster || '';
  const meta = { id: 'trimz:' + s.slug, type: 'series', name: s.name, poster: _mainPoster || undefined, background: _mainPoster || undefined, /* v1.34.501: ব্যাকগ্রাউন্ড/কভার = মূল-পোস্টার (EP1-থাম্বনেইল-নয়) */ description: s.desc || undefined, posterShape: 'regular', releaseInfo: s.eps.length ? s.eps.length + ' episodes' : '', videos: s.eps.slice(0, 600).map(e => ({ id: 'trimz:' + s.slug + ':1:' + e.n, name: 'E' + e.n, title: 'E' + e.n, season: 1, episode: e.n, thumbnail: e.poster || undefined, released: '', duration: e.dur ? Math.max(1, Math.round(e.dur / 60)) + ' min' : undefined })) };
  return meta;
}
function subsRaw(s, n) { // EP-স্তরের-সাব-অগ্রাধিকার, নইলে সিরিজ-স্তরের
  return (s && s.eps && s.eps[n - 1] && s.eps[n - 1]._subs && s.eps[n - 1]._subs.length) ? s.eps[n - 1]._subs : ((s && s.subs) || []);
}
async function subsFor(slug, ep, ms, origin) {
  const s = await series(slug, ms);
  const n = Math.max(1, Number(ep) || 1);
  const direct = subsRaw(s, n);
  if (direct.length) return direct;
  const e = s && s.eps && (s.eps.find(x => x.n === n) || s.eps[n - 1]);
  if (!s || !s.projectId || !e || !e.shotId) return [];
  const enMap = await fetchSubMap(s.projectId, 'en', Math.min(ms || 5500, 4500)).catch(() => null);
  const shotEntry = enMap && enMap[e.shotId];
  if (!shotEntry || !shotEntry.en || !Array.isArray(shotEntry.en.segments) || !shotEntry.en.segments.length) return [];
  const base = origin ? String(origin).replace(/\/+$/, '') : '';
  const trimQ = e.trimIn > 0 ? ('?t=' + encodeURIComponent(String(e.trimIn))) : '';
  return TRIMZ_LANGS.map(l => ({
    id: 'tz-' + e.shotId.slice(0, 8) + '-' + l.code.toLowerCase(),
    url: base + '/trimz/sub/' + encodeURIComponent(s.projectId) + '/' + encodeURIComponent(e.shotId) + '/' + encodeURIComponent(l.code) + '.vtt' + trimQ,
    lang: l.iso,
  }));
}
async function streams(slug, season, ep, ms, origin) {
  const s = await series(slug, ms);
  const n = Math.max(1, Number(ep) || 1);
  const e = s.eps.find(x => x.n === n) || s.eps[n - 1];
  if (!e) return [];
  const [subs, h] = await Promise.all([
    subsFor(slug, n, ms, origin).catch(() => subsRaw(s, n)),
    e.mux ? muxHeight((e.mux.match(/stream\.mux\.com\/([A-Za-z0-9_-]+?)\.m3u8/) || [])[1] || '', ms).catch(() => 0) : Promise.resolve(0),
  ]);
  const out = [];
  if (e.mux) {
    const txt = '\u29c9 ' + s.name + '\n\u29e0 S1E' + e.n + '\n\u229e Soapbox \u2317 Original';
    const card = { name: '\u25a5 ' + (h || 'HLS') + ' \u25a5', title: txt, description: txt, quality: h ? String(h) : '', url: e.mux, behaviorHints: { notWebReady: false, isBingeable: true, filename: 'trimz-e' + e.n + '.m3u8' }, bingeGroup: 'trimz|' + s.slug };
    if (subs.length) card.subs = subs;
    out.push(card);
  }
  if (e.mp4 && /^https?:\/\/.+\.(mp4)(\?|$)/i.test(e.mp4)) {
    const txt2 = '\u29c9 ' + s.name + ' (MP4)\n\u29e0 S1E' + e.n + '\n\u229e Soapbox \u2317 Direct';
    const card2 = { name: '\u25a5 ' + (h || 720) + ' MP4 \u25a5', title: txt2, description: txt2, quality: h ? String(h) : '720', url: e.mp4, behaviorHints: { notWebReady: false, isBingeable: true, filename: 'trimz-e' + e.n + '.mp4' }, bingeGroup: 'trimz|' + s.slug };
    if (subs.length) card2.subs = subs;
    out.push(card2);
  }
  TRZ_ST.cards += out.length;
  return out;
}
module.exports = { stats, feed, latestPage, search, series, catalog, meta, streams, subsFor, renderVtt, muxHeight, genreBrowse, GENRES, API };
