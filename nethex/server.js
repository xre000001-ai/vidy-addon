import http from 'node:http';
import fs from 'node:fs';
import { run as search } from './mb-lib/search.js';
import { run as runMatrix } from './mb-lib/episode-matrix.js';
import { fetch as directFetch } from 'undici';   // Cinemeta / IMDb suggestion only
import { poolStart, poolStats, checkerStats, onBenchReady } from './mb-lib/pool.js';

process.on('unhandledRejection', (e) => { if (process.env.NMDEBUG) console.error('[nx:unhandled]', e); });
process.on('uncaughtException', (e) => { console.error('[nx:uncaught]', String(e && e.message || e).slice(0, 160)); });

const PORT = Number(process.env.PORT || 7000);
const VERSION = '2.10.6';
const CINEMETA = 'https://v3-cinemeta.strem.io';
const PUBLIC_BASE = process.env.PUBLIC_BASE || 'https://5a16d5684c14-nethex.baby-beamup.club';
let LOGO_BUF = null;
try { LOGO_BUF = fs.readFileSync(new URL('./logo.png', import.meta.url)); } catch { LOGO_BUF = null; }
// v2.4.0 MASS-USER cache: TTL 30min + max 400 keys (oldest evicted) —
// a shared Map used to grow without bound under many users
const CACHE_TTL = 30 * 60 * 1000;
// v2.10.5: the signed CDN links expire in ~2h -> a 90-min positive cache could hand out
// dead links (CDN then answers "426 Forbidden" and the card cannot play). 15 min is safe.
const POS_TTL = 15 * 60 * 1000;
const CACHE_MAX = 400;
const cache = new Map();          // key -> { streams, at }
function cacheGet(key) {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() - e.at > (e.ttl || CACHE_TTL)) {
    cache.delete(key); return null;
  }
  return e.streams;
}
function cacheSet(key, streams, ttl = CACHE_TTL) {
  if (!cache.has(key) && cache.size >= CACHE_MAX) {
    let n = 50;
    for (const k of cache.keys()) {   // insertion order = oldest first
      cache.delete(k);
      if (--n <= 0) break;
    }
  }
  cache.set(key, { streams, at: Date.now(), ttl });
}

const BG = new Set();          // v2.9.4: keys with a bg re-resolve in flight
const metaCache = new Map();   // v2.9.1: type:id -> { at, m } (30min)
const metaInflight = new Map();
const RING = [];               // v2.10.2: শেষ-৫০-রিজলভ-ধাপ (stdio:'ignore'-এর-ভেতরে-চোখ)
function ring(l) { RING.push((Date.now() % 1000000) + ' ' + l); if (RING.length > 50) RING.shift(); }
async function meta(type, id) {
  const __t0 = Date.now();
  const ck = `${type}:${id}`;
  const e = metaCache.get(ck);
  if (e && Date.now() - e.at < 30 * 60 * 1000) return e.m;
  const fl = metaInflight.get(ck);
  if (fl) return fl;
  const pr = (async () => {
    const save = (m, tag) => {
      if (metaCache.size >= 300) metaCache.delete(metaCache.keys().next().value);
      metaCache.set(ck, { at: Date.now(), m });
      ring(`meta ${tag} ok ${type}:${id} +${Date.now() - __t0}ms`);
      return m;
    };
    const cmP = (async () => {
      const r = await directFetch(`${CINEMETA}/meta/${type}/${id}.json`, { signal: AbortSignal.timeout(3800) });
      const m = (await r.json())?.meta || null;
      if (!m || !m.name) throw new Error('cinemeta-empty');
      return { m, tag: 'cinemeta' };
    })();
    let settled = false, hT = null;
    cmP.then(() => { settled = true; if (hT) clearTimeout(hT); }, () => {});
    const sgP = new Promise((resolve, reject) => {
      hT = setTimeout(() => {
        if (settled) { reject(new Error('cm-won')); return; }
        (async () => {
          const ir = await directFetch('https://v2.sg.media-imdb.com/suggestion/' + (String(id)[2] || 't') + '/' + id + '.json', { signal: AbortSignal.timeout(3200) });
          const x = ((await ir.json())?.d || []).find(x => x.id === id);
          if (!x || !x.l) throw new Error('imdb-empty');
          return { m: { name: x.l, releaseInfo: x.yr ? String(x.yr) : (x.y ? String(x.y) : ''), type, imdb_id: id }, tag: 'imdb-fallback' };
        })().then(resolve, reject);
      }, 850);
      hT?.unref?.();
    });
    try {
      const win = await Promise.any([cmP, sgP]);
      return save(win.m, win.tag);
    } catch (_) {
      ring(`meta NONE ${type}:${id} +${Date.now() - __t0}ms`);
      return null;
    } finally {
      settled = true;
      if (hT) clearTimeout(hT);
    }
  })();
  metaInflight.set(ck, pr);
  try { return await pr; } finally {
    if (metaInflight.get(ck) === pr) metaInflight.delete(ck);
  }
}
function n(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
const nonAscii = s => /[^\x00-\x7F]/.test(String(s || ''));
const JUNKY = /🎧|8d|sleep ambient|lofi|ringtone|\bbgm\b|instrumental|karaoke|full video|video song|fingerstyle|piano cover/i;
function choose(results, title, year, type) {
  const clean = results.filter(x => !JUNKY.test(x.title || ''));
  return choose0(clean.length ? clean : results, title, year, type) || choose0(results, title, year, type);
}
function chooseList(results, title, year, type, wantN = 3) {
  const t = n(title);
  const ok = x => !nonAscii(x.title) || nonAscii(title);
  const wantT = type === 'series' ? 2 : type === 'movie' ? 1 : 0;
  const pool = wantT ? results.filter(x => Number(x.subjectType) === wantT) : [];
  const use = pool.length ? pool : results;
  const out = [];
  const push = x => { if (x && x.detailPath && !out.some(y => y.detailPath === x.detailPath)) out.push(x); };
  use.forEach(x => { if (ok(x) && n(x.title) === t) push(x); });
  use.forEach(x => { if (ok(x) && (n(x.title).includes(t) || t.includes(n(x.title)))) push(x); });
  use.filter(x => !out.includes(x))
    .map(x => [simQ(title, x.title), x]).sort((a, b) => b[0] - a[0])
    .forEach(([q, x]) => { if (q >= 0.6 && ok(x)) push(x); });
  if (year) use.forEach(x => { if (ok(x) && String(x.releaseDate || '').startsWith(String(year))) push(x); });
  return out.slice(0, wantN);
}
function choose0(results, title, year, type) {
  const t = n(title);
  const ok = x => !nonAscii(x.title) || nonAscii(title);
  const wantT = type === 'series' ? 2 : type === 'movie' ? 1 : 0;
  const pool = wantT ? results.filter(x => Number(x.subjectType) === wantT) : [];
  const use = pool.length ? pool : results;
  return use.find(x => ok(x) && n(x.title) === t)
    || use.find(x => ok(x) && (n(x.title).includes(t) || t.includes(n(x.title))))
    || use.find(x => ok(x) && year && String(x.releaseDate || '').startsWith(String(year)))
    || use[0];
}
const _toks = s => (String(s || '').toLowerCase().match(/[a-z0-9]+/g) || []);
const _STOPW = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'vs', 'no', 'part', 'movie', 'season', 'episode', 'special', 'ova', 'ona', 'tv']);
function simQ(aTitle, bName) {
  const A = [...new Set(_toks(aTitle))].filter(w => !_STOPW.has(w));
  const B = [...new Set(_toks(bName))].filter(w => !_STOPW.has(w));
  if (A.length < 2 || B.length < 2) return 0;
  const setB = new Set(B);
  let sh = 0; for (const w of A) if (setB.has(w)) sh++;
  if (sh < 3) return 0;
  return sh / Math.min(A.length, B.length);
}

const SRQ_TTL = 6 * 60 * 60 * 1000;
const srqCache = new Map();
async function resultsFor(q) {
  const k = String(q || '').toLowerCase();
  const e = srqCache.get(k);
  if (e && Date.now() - e.at < e.ttl) return e.r;
  const fl = srqCache.__fl || (srqCache.__fl = new Map());
  if (fl.has(k)) return fl.get(k);
  const pr = (async () => {
    const sr = await search({ q, limit: 20, page: 1 });
    const r = sr.body?.results || [];
    const w = n(q);
    const good = r.some(x => { const t = n(x.title); return t && (t === w || t.startsWith(w) || w.startsWith(t) || t.includes(w) || w.includes(t)); });
    const ttl = good ? SRQ_TTL : 45e3;
    if (r.length) {
      if (!srqCache.has(k) && srqCache.size >= 200) srqCache.delete(srqCache.keys().next().value);
      srqCache.set(k, { at: Date.now(), ttl, r });
    }
    return r;
  })();
  fl.set(k, pr);
  try { return await pr; } finally {
    if (fl.get(k) === pr) fl.delete(k);
  }
}

const SUBJ_TTL = 30 * 60 * 1000;
const subjCache = new Map();     // `${type}:${imdb}` -> { at, m, year, item, results }
const subjInflight = new Map();
async function resolveSubject(type, imdb, tR0 = Date.now()) {
  const sk = `${type}:${imdb}`;
  const hit = subjCache.get(sk);
  if (hit && Date.now() - hit.at < SUBJ_TTL) return hit.val;
  const fl = subjInflight.get(sk);
  if (fl) return fl;
  const pr = (async () => {
    const m = await meta(type, imdb);
    if (process.env.NMDEBUG) console.error('[nx] meta +' + (Date.now() - tR0) + 'ms', m?.name || '(none)');
    if (!m?.name) return null;
    const year = String(m.releaseInfo || '').slice(0, 4);
    const base = String(m.name).trim();
    const baseKey = base.toLowerCase();
    const preEntry = srqCache.get(baseKey);
    const wasCached = !!(preEntry && Date.now() - preEntry.at > 5000 && Date.now() - preEntry.at < preEntry.ttl);
    const noColon = base.replace(/[:\u2013\u2014]+/g, ' ').replace(/\s+/g, ' ').trim();
    const variants = [...new Set([base, noColon, base.replace(/\s*[:\u2013\u2014-]\s.*$/, '').trim(), year ? `${base} ${year}` : '', String(m.originalName || '').trim()].filter(Boolean))].slice(0, 4);
    let results = [];
    if (variants.length === 1) {
      results = await resultsFor(variants[0]).catch(() => []);
    } else {
      // Stagger alt-variants by 350ms so exact-title hits don't fire 4x3=12 search Consensus calls at t=0!
      results = await new Promise((res) => {
        let started = 0, done = 0, best = null, settled = false, altTimer = null;
        const finish = (x) => {
          if (!settled) {
            settled = true;
            if (altTimer) clearTimeout(altTimer);
            res(x);
          }
        };
        const score = (r) => {
          if (!r.length) return 0;
          const c = choose(r, m.name, year, type);
          const t = n(c?.title), q = n(m.name);
          return t === q ? 3 : (t.includes(q) || q.includes(t)) ? 2 : 1;
        };
        const launch = (v) => {
          started++;
          resultsFor(v).then(r => ({ r })).catch(() => ({ r: [] })).then(({ r }) => {
            done++;
            const sc = score(r);
            if (sc >= 3) return finish(r);
            if (r.length && (!best || sc > best.sc)) best = { r, sc };
            if (done === started && (!altTimer || started === variants.length)) finish(best ? best.r : []);
          });
        };
        launch(variants[0]);
        altTimer = setTimeout(() => {
          altTimer = null;
          if (settled) return;
          for (let i = 1; i < variants.length; i++) launch(variants[i]);
        }, 350);
      });
    }
    const wq = n(m.name);
    const rawWanted = String(m.name || '');
    const matchQ = it => {
      const t = n(it?.title);
      if (!t || JUNKY.test(it.title)) return 0;
      if (nonAscii(it.title) && !nonAscii(rawWanted)) return 1;
      if (t === wq) return 3;
      if (t.startsWith(wq) || wq.startsWith(t)) return 2;
      if (t.includes(wq) || wq.includes(t)) return 1;
      if (simQ(it.title, rawWanted) >= 0.6) return 2;
      return 0;
    };
    let item = choose(results, m.name, year, type);
    // Only bypass srqCache when resultsFor(base) served an older cached view (avoid double-searching fresh misses)
    if (matchQ(item) < 2 && wasCached) {
      const sr2 = await search({ q: base, limit: 20, page: 1 }).catch(() => null);
      const r2 = sr2?.body?.results || [];
      if (r2.length) {
        const it2 = choose(r2, m.name, year, type);
        if (matchQ(it2) > matchQ(item)) { results = r2; item = it2; }
      }
    }
    if (process.env.NMDEBUG) console.error('[nx] +' + (Date.now() - tR0) + 'ms search:', results.length, 'rows | chosen:', item?.title, '| matchQ:', matchQ(item), '| dp:', item?.detailPath);
    ring(`search ${results.length}rows chosen:${item?.title || '-'} q:${matchQ(item)} dp:${item?.detailPath ? 1 : 0} +${Date.now() - tR0}ms`);
    let altOK = false;
    if (matchQ(item) < 2) {
      try {
        const ir = await directFetch('https://v2.sg.media-imdb.com/suggestion/' + (String(imdb)[2] || 't') + '/' + imdb + '.json', { signal: AbortSignal.timeout(3500) });
        const jd = await ir.json();
        const en = (jd?.d || []).find(x => x.id === imdb)?.l;
        if (en && n(en) !== n(base)) {
          const sr3 = await search({ q: en, limit: 20, page: 1 }).catch(() => null);
          const r3 = sr3?.body?.results || [];
          if (r3.length) {
            const it3 = choose(r3, en, year, type);
            const q3 = n(en);
            const t3 = n(it3?.title);
            const good3 = it3?.detailPath && (t3 === q3 || t3.startsWith(q3) || q3.startsWith(t3) || simQ(it3.title, en) >= 0.6);
            if (good3) { results = r3; item = it3; altOK = true; }
          }
        }
      } catch { }
    }
    if (!item?.detailPath || (matchQ(item) < 2 && !altOK)) {
      ring(`giveup q:${matchQ(item)} alt:${altOK ? 1 : 0} +${Date.now() - tR0}ms`);
      return null;
    }
    const val = { m, year, item, results };
    if (!subjCache.has(sk) && subjCache.size >= 300) subjCache.delete(subjCache.keys().next().value);
    subjCache.set(sk, { at: Date.now(), val });
    return val;
  })();
  subjInflight.set(sk, pr);
  try { return await pr; } finally {
    if (subjInflight.get(sk) === pr) subjInflight.delete(sk);
  }
}

async function resolveWithInfo(type, imdb, season, episode) {
  const tR0 = Date.now();
  const sub = await resolveSubject(type, imdb, tR0);
  if (!sub) return { streams: [], hadSubject: false };
  const { m, year, item, results } = sub;
  let r = await runMatrix({ id: item.detailPath, subjectId: item.subjectId, title: item.title || m.name, season, episode, wantSubs: false });
  if (process.env.NMDEBUG) console.error('[nx] +' + (Date.now() - tR0) + 'ms matrix status:', r.status, r.status === 200 ? `langs:${(r.body.languages || []).length}` : '');
  if ((r.status === 200 && !(r.body?.languages || []).length) || r.status >= 500 || r.status === 404) {
    const cands = chooseList(results, m.name, year, type, 4).filter(x => x.detailPath !== item.detailPath).slice(0, 2);
    if (cands.length) {
      const rWin = await new Promise((res) => {
        let left = cands.length, done = false;
        const fin = (v) => { if (!done) { done = true; res(v); } };
        cands.forEach((c2) => {
          if (process.env.NMDEBUG) console.error('[nx] matrix fallback on', item.detailPath, 'status=' + r.status, '- racing candidate', c2.detailPath);
          runMatrix({ id: c2.detailPath, subjectId: c2.subjectId, title: c2.title || m.name, season, episode, wantSubs: false })
            .then(r2 => {
              if (r2.status === 200 && (r2.body?.languages || []).length) fin(r2);
              else if (--left === 0) fin(null);
            })
            .catch(() => { if (--left === 0) fin(null); });
        });
      });
      if (rWin) r = rWin;
    }
  }
  if (r.status !== 200) { ring(`matrix status:${r.status} +${Date.now() - tR0}ms`); return { streams: [], hadSubject: true }; }
  const b = r.body;
  const streams = [];
  for (const lang of (b.languages || [])) {
    for (const x of (lang.qualities || [])) {
      if (!x.url || x.vipLocked) continue;
      streams.push(glassCard(b, lang, x, type, season, episode, year, b.subtitles));
    }
  }
  if (process.env.NMDEBUG) console.error('[nx] +' + (Date.now() - tR0) + 'ms langs:', (b.languages || []).length, '| qualities:', streams.length, '| title:', b.title);
  ring(`langs:${(b.languages || []).length} qualities:${streams.length} +${Date.now() - tR0}ms`);
  streams.sort((a, z) => (z._reso || 0) - (a._reso || 0));
  const t = n(b.title);
  const nmOf = st => { const m2 = String(st.name || '').match(/✹ (.*)$/); return n(m2 ? m2[1] : st.title || ''); };
  const exact = streams.filter(st => { const nm = nmOf(st); return !nm || nm === t || t.startsWith(nm) || nm.startsWith(t); });
  const rest = streams.filter(st => !exact.includes(st));
  if (process.env.NMDEBUG) console.error('[nx] done +' + (Date.now() - tR0) + 'ms cards=' + (exact.length + rest.length));
  return {
    streams: [...exact, ...rest].slice(0, Math.max(8, Number(process.env.NX_CARD_CAP || 0) || 40)),
    hadSubject: true,
  };
}
async function resolve(type, imdb, season, episode) {
  return (await resolveWithInfo(type, imdb, season, episode)).streams;
}

// ---- v2.9.3 card format: the OLD MovieBox glass spec --------------------
const CODEC_LABEL = { hevc: "HEVC", h265: "HEVC", h264: "H.264", avc: "H.264", av1: "AV1" };
function qlLabel(r) {
  r = Number(r) || 0;
  if (r >= 2160) return "UHD 2160p";
  if (r >= 1080) return "FHD 1080p";
  if (r >= 720) return `HD ${r}p`;
  return r ? `SD ${r}p` : "HLS";
}
function fmtSizeMb(mb) {
  const n = Number(mb) || 0;
  if (n < 10) return "";
  return n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n.toFixed(1)} MB`;
}
function fmtDur(secs) {
  const x = Math.round(Number(secs) || 0);
  if (x < 60) return "";
  if (x >= 3600) return `${Math.floor(x / 3600)}h${String(Math.floor((x % 3600) / 60)).padStart(2, "0")}m`;
  return `${Math.floor(x / 60)} min`;
}
function subLine(subs) {
  const codes = (subs || []).map(x => String(x.lanCode || x.id || "").trim()).filter(Boolean);
  if (!codes.length) return "";
  const more = codes.length > 3 ? ` +${codes.length - 3}` : "";
  return ` ⟡ ${codes.length} SUB · ${codes.slice(0, 3).join(", ")}${more}`;
}
function glassCard(b, lang, x, ctype, season, episode, year, subs) {
  const langName = lang.lanName || "Original";
  const dub = /^original/i.test(langName) ? "" : langName;
  const isDash = Boolean(x.isDash || x.format === "DASH" || /\.mpd(?:$|\?)/i.test(String(x.url || "")));
  const t1 = [ctype === "series" ? `◫ S${String(season).padStart(2, "0")} E${String(episode).padStart(2, "0")}` : "◫ MOVIE"];
  const size = fmtSizeMb(x.size_mb); if (size) t1.push(`◇ ${size}`);
  const codec = CODEC_LABEL[(x.codec || "").toLowerCase()] || ""; if (codec) t1.push(`▧ ${codec}`);
  if (isDash) t1.push("◈ DASH");
  const dur = fmtDur(x.duration_sec); if (dur) t1.push(`◷ ${dur}`);
  const lines = [t1.join(" ")];
  if (dub) lines.push(`◈ ${dub}`);
  lines.push("⌗ MovieBox", `◴ ${year}${subLine(subs)}`);
  const reqHdrs = Object.assign(
    { Referer: "https://movieboxonline.net/", Origin: "https://movieboxonline.net", "User-Agent": "Mozilla/5.0" },
    x.signCookie ? { Cookie: x.signCookie } : {},
    (x.signHeaderKey && x.signCookie) ? { [x.signHeaderKey]: x.signCookie } : {}
  );
  return {
    name: `♧ ${qlLabel(x.resolution)}${isDash ? " DASH" : ""}  ✹ ${b.title}`,
    description: lines.join("\n"),
    url: x.url,
    behaviorHints: {
      notWebReady: isDash,
      isBingeable: true,
      filename: isDash ? "stream.mpd" : "stream.mp4",
      proxyHeaders: { request: reqHdrs },
    },
    bingeGroup: `mbxr|${b.title}::|${dub || "Original"}${isDash ? "|dash" : ""}`,
    _lang: langName,
    _reso: Number(x.resolution) || null,
    _format: isDash ? "DASH" : "MP4",
  };
}
function filterStreams(streams, searchParams) {
  const preferred = (searchParams.get('preferred') || searchParams.get('quality') || '').split(',').map(x => x.trim()).filter(Boolean);
  const nonPreferred = new Set((searchParams.get('nonpreferred') || '').split(',').map(x => x.trim()).filter(Boolean));
  const languages = new Set((searchParams.get('language') || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
  const qOf = stream => stream._reso ? `${stream._reso}p` : (String(stream.name).match(/(\d+)p/)?.[0] || '');
  const lOf = stream => String(stream._lang || 'original').toLowerCase();
  const audioMatches = stream => {
    const language = lOf(stream);
    return !languages.size || [...languages].some(item => language === item || language.startsWith(`${item} `) || (item === 'original' && language.startsWith('original')));
  };
  const usable = streams.filter(stream => !nonPreferred.has(qOf(stream)) && audioMatches(stream));
  if (!preferred.length) return usable;
  const top = usable.filter(stream => preferred.includes(qOf(stream)));
  return top.length ? top : usable;
}
const manifest = { id: 'community.nethex', version: VERSION, name: 'MovieBox', logo: `${PUBLIC_BASE}/logo.png`, description: 'Direct multi-language MP4 streams (movies, series, dubs, subtitles) with quality & audio filters. API rides the proxy pool; playback is direct CDN.', resources: ['stream', 'subtitles'], types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: [], behaviorHints: { configurable: true, configurationRequired: false } };
function send(res, status, body) {
  if (res.writableEnded || res.destroyed) return;
  const s = JSON.stringify(body);
  if (!res.headersSent) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Pragma': 'no-cache', 'Access-Control-Allow-Origin': '*' });
  }
  res.end(s);
}
const INFLIGHT_RESOLVE = new Map();
const SUBS_TTL = 15 * 60 * 1000;
const subsCache = new Map();
const subsInflight = new Map();
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (u.pathname === '/manifest.json') return send(res, 200, manifest);
    if (u.pathname === '/logo.png') {
      if (!LOGO_BUF) return send(res, 404, { error: 'no logo' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
      return res.end(LOGO_BUF);
    }
    if (u.pathname === '/health') return send(res, 200, { ok: true, version: VERSION, mode: 'direct-mp4', pool: poolStats().healthy, waves: checkerStats().waves, size: poolStats().size, hits: poolStats().hits, conc: poolStats().conc });
    if (u.pathname === '/debug/ring') return send(res, 200, RING.slice(-50));
    if (u.pathname === '/debug/pool') {
      if (u.searchParams.get('k') !== 'nethex-dbg-7f3a') return send(res, 404, { error: 'not found' });
      return send(res, 200, poolStats());
    }
    const sm = u.pathname.match(/^\/subtitles\/(movie|series)\/([^/]+?)(?:\.json)?$/);
    if (sm) {
      const [imdb, season = '1', episode = '1'] = decodeURIComponent(sm[2]).split(':');
      const sk = `${sm[1]}:${imdb}:${season}:${episode}`;
      const hit = subsCache.get(sk);
      if (hit && Date.now() - hit.at < SUBS_TTL) return send(res, 200, { subtitles: hit.subtitles });
      let pr = subsInflight.get(sk);
      if (!pr) {
        pr = (async () => {
          const sub = await resolveSubject(sm[1], imdb);
          if (!sub?.item?.detailPath) return [];
          const r = await runMatrix({ id: sub.item.detailPath, season, episode, wantSubs: true, subsMaxMs: 4500 });
          const subtitles = (r.body?.subtitles || []).filter(x => x.url).map(x => ({ id: String(x.id || x.lanCode || x.lanName), url: x.url, lang: x.lanName || x.lanCode || 'Unknown' }));
          if (subtitles.length) {
            if (!subsCache.has(sk) && subsCache.size >= 200) subsCache.delete(subsCache.keys().next().value);
            subsCache.set(sk, { at: Date.now(), subtitles });
          }
          return subtitles;
        })().catch(() => []).finally(() => { if (subsInflight.get(sk) === pr) subsInflight.delete(sk); });
        subsInflight.set(sk, pr);
      }
      return send(res, 200, { subtitles: await pr });
    }
    const m = u.pathname.match(/^\/stream\/(movie|series)\/([^/]+?)(?:\.json)?$/);
    if (m) {
      const [imdb, season = '1', episode = '1'] = decodeURIComponent(m[2]).split(':');
      const qualityKey = u.searchParams.get('preferred') || u.searchParams.get('quality') || '';
      const nonPreferredKey = u.searchParams.get('nonpreferred') || '';
      const languageKey = u.searchParams.get('language') || '';
      const key = `${m[1]}:${imdb}:${season}:${episode}`;
      const forceFresh = u.searchParams.get('fresh') === '1';
      let streams = forceFresh ? null : cacheGet(key);
      if (streams && streams.length === 0) {
        if (!BG.has(key)) {
          BG.add(key);
          setTimeout(() => {
            resolve(m[1], imdb, season, episode)
              .then(y => { if (y.length) cacheSet(key, y, POS_TTL); })
              .catch(() => {})
              .finally(() => BG.delete(key));
          }, 300).unref?.();
        }
        return send(res, 200, { streams: [] });
      }
      if (!streams) {
        let p = INFLIGHT_RESOLVE.get(key);
        if (!p) {
          p = resolveWithInfo(m[1], imdb, season, episode)
            .then(({ streams: x, hadSubject }) => {
              if (x.length) cacheSet(key, x, POS_TTL);
              // Staggered series binge prewarm (ep+1 at +4s, ep+2 at +9.5s; skip already cached/inflight)
              if (x.length && m[1] === 'series') {
                const epNum = Number(episode) || 1;
                [1, 2].forEach((off, idx) => {
                  const nextEp = epNum + off;
                  const nk = `${m[1]}:${imdb}:${season}:${nextEp}`;
                  setTimeout(() => {
                    if (cacheGet(nk) || INFLIGHT_RESOLVE.has(nk)) return;
                    resolve('series', imdb, season, nextEp)
                      .then(y => { if (y.length) cacheSet(nk, y, POS_TTL); })
                      .catch(() => {});
                  }, idx === 0 ? 4000 : 9500).unref?.();
                });
              }
              // Only schedule 45s heal when the title existed on MovieBox (or bench was still warming)
              if (!x.length && (hadSubject || poolStats().healthy < 8) && !BG.has(key)) {
                BG.add(key);
                setTimeout(() => {
                  resolve(m[1], imdb, season, episode)
                    .then(y => { if (y.length) cacheSet(key, y, POS_TTL); })
                    .catch(() => {})
                    .finally(() => BG.delete(key));
                }, 45000).unref?.();
              }
              return x;
            })
            .catch(() => [])
            .finally(() => { if (INFLIGHT_RESOLVE.get(key) === p) INFLIGHT_RESOLVE.delete(key); });
          INFLIGHT_RESOLVE.set(key, p);
        }
        let raceTimer = null;
        try {
          streams = await Promise.race([
            p,
            new Promise(r => { raceTimer = setTimeout(() => r(null), 30000); }),
          ]);
        } finally {
          if (raceTimer) clearTimeout(raceTimer);
        }
        if (streams === null) {
          p.catch(() => {});
          return send(res, 200, { streams: [], message:
            'resolving — tap streams again in a moment' });
        }
      }
      const filtered = filterStreams(streams, new URLSearchParams({ preferred: qualityKey, nonpreferred: nonPreferredKey, language: languageKey }));
      return send(res, 200, { streams: filtered });
    }
    if (u.pathname === '/configure' || u.pathname === '/config' || u.pathname === '/configure-v2') {
      const manifestUrl = `${PUBLIC_BASE}/manifest.json`;
      const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0b0d12"><title>MovieBox — Configure</title><style>*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% 0%,#183629 0,#0b0d12 35%);color:#eef1f6;font:14px Inter,system-ui,-apple-system,Segoe UI,sans-serif}.shell{max-width:760px;margin:auto;padding:22px 16px 46px}.top{display:flex;align-items:center;justify-content:space-between;gap:14px}.brand{font-size:29px;font-weight:850;letter-spacing:.4px}.brand b{color:#35d07f}.version{font-size:11px;color:#9ba5b5;background:#151b25;border:1px solid #283242;border-radius:999px;padding:6px 10px}.sub{color:#9ba5b5;margin:7px 0 20px}.tabs{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;background:#11161f;border:1px solid #252f3e;border-radius:13px;padding:6px;position:sticky;top:10px;z-index:2}.tab{border:0;background:transparent;color:#9ba5b5;border-radius:9px;padding:10px 5px;font-weight:750;cursor:pointer}.tab.active{background:#1d6546;color:#f1fff7}.panel{display:none}.panel.active{display:block}.card{background:linear-gradient(145deg,#171f2a,#111720);border:1px solid #2d3949;border-radius:18px;padding:19px;margin-top:14px;box-shadow:0 12px 30px #0003}.eyebrow{font-size:11px;color:#35d07f;text-transform:uppercase;letter-spacing:1.1px;font-weight:800}.heading{font-size:19px;font-weight:800;letter-spacing:-.2px;margin:7px 0 5px}.muted{color:#9ba5b5}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}.stat{background:#10151d;border:1px solid #252f3e;border-radius:11px;padding:12px}.stat small{display:block;color:#8894a5;font-size:11px;margin-bottom:5px}.stat strong{font-size:13px}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}.chip{border:1px solid #344154;background:#202936;color:#dce4ee;border-radius:999px;padding:9px 13px;cursor:pointer;font-weight:650}.chip.active{background:#176c46;border-color:#35d07f;color:#fff}.chip:focus{outline:2px solid #35d07f;outline-offset:2px}.status{font-size:12px;margin-top:10px;color:#9ba5b5}.actions{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:16px}.btn{display:block;text-align:center;border:0;text-decoration:none;border-radius:10px;padding:13px 10px;font-weight:850;cursor:pointer}.primary{background:#35d07f;color:#07130d}.secondary{background:#222b38;color:#eef1f6;border:1px solid #344154}.manifest{width:100%;background:#0d1219;color:#b9c5d5;border:1px solid #344154;border-radius:9px;padding:12px;margin-top:10px;font-size:12px}.note{font-size:12px;line-height:1.55;color:#8793a5;margin:12px 0 0}.check{display:flex;gap:10px;align-items:flex-start;padding:11px 0;border-bottom:1px solid #252f3e}.check:last-child{border:0}.dot{width:8px;height:8px;border-radius:50%;background:#35d07f;margin-top:5px;flex:none}</style></head><body><main class="shell"><header class="top"><div class="brand"><b>MovieBox</b></div><div class="version">v${VERSION}</div></header><p class="sub">Direct streams, audio choices and subtitles for Stremio.</p><nav class="tabs" role="tablist"><button class="tab active" data-tab="setup">Setup</button><button class="tab" data-tab="quality">Quality</button><button class="tab" data-tab="audio">Audio</button><button class="tab" data-tab="about">About</button></nav><section class="panel active" data-panel="setup"><div class="card"><div class="eyebrow">Ready to install</div><div class="heading">Install MovieBox in Stremio</div><div class="muted">Your selected filters are included in the manifest link below.</div><div class="actions"><a class="btn primary" href="stremio://${manifestUrl.replace(/^https?:\/\//, '')}">▶ Install in Stremio</a><a class="btn secondary" href="${manifestUrl}" target="_blank" rel="noreferrer">↗ Open manifest</a></div><input class="manifest" readonly aria-label="MovieBox manifest URL" value="${manifestUrl}" onclick="this.select()"><button class="btn secondary" style="width:100%;margin-top:9px" data-copy>Copy manifest link</button><p class="note" data-copy-status>Tip: if the app opens without installing, use “Copy manifest link” and paste it into Stremio’s Add-ons search box.</p></div><div class="card"><div class="eyebrow">Connection</div><div class="grid"><div class="stat"><small>Playback</small><strong>Direct MP4 / CDN</strong></div><div class="stat"><small>Sources</small><strong>MovieBox</strong></div><div class="stat"><small>Content</small><strong>Movies · Series</strong></div><div class="stat"><small>Subtitles</small><strong>Direct CDN captions</strong></div></div></div></section><section class="panel" data-panel="quality"><div class="card"><div class="eyebrow">Resolution strategy</div><div class="heading">Preferred resolution</div><div class="muted">Preferred qualities are returned first. If none exist, MovieBox falls back to every allowed quality.</div><div class="chips" data-filter-group="preferred"><button type="button" class="chip active" data-filter="any">Any</button><button type="button" class="chip">1080p</button><button type="button" class="chip">720p</button><button type="button" class="chip">480p</button><button type="button" class="chip">360p</button></div><div class="status" data-preferred-status>Any resolution preferred</div></div><div class="card"><div class="eyebrow">Resolution rules</div><div class="heading">Non-preferred resolutions</div><div class="muted">Selected resolutions are blocked completely. Unselected resolutions remain valid fallbacks.</div><div class="chips" data-filter-group="nonpreferred"><button type="button" class="chip">1080p</button><button type="button" class="chip">720p</button><button type="button" class="chip">480p</button><button type="button" class="chip">360p</button></div><div class="status" data-nonpreferred-status>No blocked resolutions</div></div></section><section class="panel" data-panel="audio"><div class="card"><div class="eyebrow">Audio filter</div><div class="heading">Preferred audio languages</div><div class="muted">Select multiple languages. Only matching direct streams will be returned.</div><div class="chips" data-filter-group="language"><button type="button" class="chip active">Original</button><button type="button" class="chip active">English</button><button type="button" class="chip active">Hindi</button><button type="button" class="chip active">Bengali</button><button type="button" class="chip active">Tamil</button><button type="button" class="chip active">Telugu</button><button type="button" class="chip">Malayalam</button><button type="button" class="chip">Kannada</button><button type="button" class="chip">Marathi</button><button type="button" class="chip">Punjabi</button><button type="button" class="chip">Arabic</button><button type="button" class="chip">Russian</button><button type="button" class="chip">Spanish</button><button type="button" class="chip">ptbr</button><button type="button" class="chip">esla</button></div><div class="status" data-language-status>6 languages selected</div></div></section><section class="panel" data-panel="about"><div class="card"><div class="eyebrow">MovieBox</div><div class="heading">Simple, direct playback</div><div class="check"><span class="dot"></span><span>IMDb title matching through Cinemeta.</span></div><div class="check"><span class="dot"></span><span>Direct stream URLs are returned to Stremio.</span></div><div class="check"><span class="dot"></span><span>No media bytes pass through the addon server.</span></div><div class="check"><span class="dot"></span><span>Language, quality and subtitle support.</span></div></div></section></main><script>const tabs=[...document.querySelectorAll('[data-tab]')],panels=[...document.querySelectorAll('[data-panel]')];tabs.forEach(t=>t.onclick=()=>{tabs.forEach(x=>x.classList.toggle('active',x===t));panels.forEach(x=>x.classList.toggle('active',x.dataset.panel===t.dataset.tab))});const base='${manifestUrl}';const values=g=>[...document.querySelectorAll('[data-filter-group='+g+'] .chip.active')].map(x=>x.textContent.trim()).filter(x=>x!=='Any');const updateFilters=()=>{const p=values('preferred'),n=values('nonpreferred'),l=values('language'),q=new URLSearchParams();if(p.length)q.set('preferred',p.join(','));if(n.length)q.set('nonpreferred',n.join(','));if(l.length)q.set('language',l.join(','));const url=base+(q.toString()?'?'+q.toString():'');document.querySelector('.manifest').value=url;document.querySelector('.primary').href='stremio://'+url.replace('https://','').replace('http://','');document.querySelector('.secondary[href]').href=url;document.querySelector('[data-preferred-status]').textContent=p.length?p.join(', ')+' preferred':'Any resolution preferred';document.querySelector('[data-nonpreferred-status]').textContent=n.length?n.join(', ')+' blocked':'No blocked resolutions';document.querySelector('[data-language-status]').textContent=l.length?l.length+' audio languages selected':'No audio language filter'};document.querySelectorAll('[data-filter-group=preferred] .chip').forEach(x=>x.onclick=()=>{if(x.dataset.filter==='any'){x.parentElement.querySelectorAll('.chip').forEach(y=>y.classList.remove('active'));x.classList.add('active')}else{x.parentElement.querySelector('[data-filter=any]').classList.remove('active');x.classList.toggle('active');if(!x.parentElement.querySelector('.chip.active'))x.parentElement.querySelector('[data-filter=any]').classList.add('active')}updateFilters()});document.querySelectorAll('[data-filter-group=nonpreferred] .chip,[data-filter-group=language] .chip').forEach(x=>x.onclick=()=>{x.classList.toggle('active');updateFilters()});document.querySelector('[data-copy]').onclick=async()=>{const b=document.querySelector('.manifest');try{await navigator.clipboard.writeText(b.value);document.querySelector('[data-copy-status]').textContent='Manifest link copied.'}catch{b.select();document.querySelector('[data-copy-status]').textContent='Select the link and copy it manually.'}};updateFilters();</script></body></html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Pragma': 'no-cache', 'Access-Control-Allow-Origin': '*' });
      return res.end(page);
    }
    if (u.pathname === '/') return send(res, 200, { name: manifest.name, configure: '/configure', install: '/manifest.json', version: VERSION });
    return send(res, 404, { error: 'Not found' });
  } catch (e) { console.error(e); return send(res, 200, { streams: [] }); }
});
poolStart();
// Warm anonymous JWT as soon as the bench verifies its first live exit (instead of cold-boot t=0)
onBenchReady(() => { search({ q: 'movie', limit: 1, page: 1 }).catch(() => {}); });
server.listen(PORT, '0.0.0.0', () => console.log(`MovieBox (NETHEX) v${VERSION} on :${PORT}`));
