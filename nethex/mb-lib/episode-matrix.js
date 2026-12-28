// Episode-matrix core: MovieBox SSR /movies/<detailPath> + play/v2 + captions.
// Supports both basic MP4 (`streams`) and DASH (`dash`) streams.

import { API, SITE, UA, commonHeaders } from "./upstream.js";
import { fetchJsonRotating, fetchWithExit, pick } from "./pool.js";
import { fetchPlayV2 } from "./play-v2.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodeNuxt(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const seen = new Map();
  function walk(v) {
    if (typeof v === "number") {
      if (v < 0) return undefined;
      if (seen.has(v)) return seen.get(v);
      const raw = arr[v];
      if (raw === null || typeof raw !== "object") return raw;
      if (Array.isArray(raw)) {
        if (raw[0] === "Reactive" || raw[0] === "ShallowReactive" || raw[0] === "Ref" || raw[0] === "ShallowRef") {
          const val = walk(raw[1]);
          seen.set(v, val);
          return val;
        }
        if (raw[0] === "Set") {
          const s = [];
          seen.set(v, s);
          for (let i = 1; i < raw.length; i++) s.push(walk(raw[i]));
          return s;
        }
        const out = [];
        seen.set(v, out);
        for (const x of raw) out.push(typeof x === "number" ? walk(x) : x);
        return out;
      }
      const out = {};
      seen.set(v, out);
      for (const [k, x] of Object.entries(raw)) out[k] = typeof x === "number" ? walk(x) : x;
      return out;
    }
    return v;
  }
  return walk(0);
}

function findSubjectInNuxt(root) {
  const seen = new Set();
  const q = [root];
  while (q.length) {
    const cur = q.shift();
    if (!cur || typeof cur !== "object" || seen.has(cur)) continue;
    seen.add(cur);
    if (cur.subjectId && cur.detailPath && (Array.isArray(cur.dubs) || cur.subjectType)) return cur;
    for (const v of Array.isArray(cur) ? cur : Object.values(cur)) {
      if (v && typeof v === "object") q.push(v);
    }
  }
  return null;
}

function parseSsrSubject(html) {
  const m = /<script[^>]+id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(String(html || ""));
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]);
    const decoded = decodeNuxt(arr);
    const subj = findSubjectInNuxt(decoded);
    if (!subj || !subj.subjectId) return null;
    // Also check if resource/seasons is adjacent in decoded object
    let resource = subj.resource || null;
    if (!resource && decoded && typeof decoded === "object") {
      const seen = new Set();
      const q = [decoded];
      while (q.length) {
        const cur = q.shift();
        if (!cur || typeof cur !== "object" || seen.has(cur)) continue;
        seen.add(cur);
        if (Array.isArray(cur.seasons)) { resource = cur; break; }
        for (const v of Array.isArray(cur) ? cur : Object.values(cur)) {
          if (v && typeof v === "object") q.push(v);
        }
      }
    }
    return { data: { subject: subj, resource } };
  } catch {
    return null;
  }
}

/** Play streams (both basic MP4 and DASH) for one variant via play/v2. */
async function variantStreams(subjectId, detailPath, season, episode) {
  const exits = [];
  const p1 = pick();
  if (p1) exits.push(p1);
  const p2 = pick(new Set(exits));
  if (p2) exits.push(p2);
  const p3 = pick(new Set(exits));
  if (p3) exits.push(p3);
  if (!exits.length) return [];

  for (const exitKey of exits) {
    try {
      const data = await fetchPlayV2({
        subjectId,
        detailPath,
        se: season,
        ep: episode,
        exitKey,
        timeoutMs: 3600,
      });
      const mp4s = Array.isArray(data?.streams) ? data.streams.map((s) => ({ ...s, _isDash: false })) : [];
      const dashes = Array.isArray(data?.dash) ? data.dash.map((s) => ({ ...s, _isDash: true })) : [];
      const combined = [...mp4s, ...dashes];
      if (combined.length > 0) return combined;
      if (data && (Array.isArray(data.streams) || Array.isArray(data.dash))) return [];
    } catch {
      // rotate to next exit / direct
    }
  }
  return [];
}

/** Captions for one variant, using its highest-res stream's videoId. */
const CAPTION_TTL = 30 * 60 * 1000;
const CAPTION_MAX = 400;
const captionCache = new Map();
async function variantCaptions(subjectId, detailPath, season, episode, videoId) {
  if (!videoId) return [];
  const ck = `${subjectId}:${detailPath}:${videoId}`;
  const hit = captionCache.get(ck);
  if (hit && Date.now() - hit.at < CAPTION_TTL) return hit.items;
  const referer = `${SITE}/play/${detailPath}`;
  const res = await fetchJsonRotating(
    `${API}/wefeed-h5api-bff/subject/caption?format=MP4&id=${videoId}&subjectId=${subjectId}&detailPath=${encodeURIComponent(detailPath)}`,
    commonHeaders(referer),
    { attempts: 2, ms: 3000, hedgeMs: 600 }
  );
  if (!res.ok) return [];
  const items = (res.data?.data?.captions || [])
    .map((c) => ({
      lanName: c.lanName || c.lan || "",
      lanCode: c.lan || "",
      url: c.url || "",
      size: parseInt(c.size || 0),
    }))
    .filter((c) => c.url);
  if (items.length) {
    if (!captionCache.has(ck) && captionCache.size >= CAPTION_MAX) {
      captionCache.delete(captionCache.keys().next().value);
    }
    captionCache.set(ck, { at: Date.now(), items });
  }
  return items;
}

function normQuality(s) {
  let u = String(s.url || "");
  const isDash = Boolean(s._isDash || /^dash$/i.test(String(s.format || "")) || /\.mpd(?:$|\?)/i.test(u));
  const tm = /[?&]t=(\d+)/.exec(u) || /:t=(\d+)/.exec(String(s.signCookie || ""));
  const tOk = tm && Number(tm[1]) > 1700000000;
  if (!tOk && !isDash) u = "";
  const resList = String(s.resolutions || s.resolution || "")
    .split(",")
    .map((x) => parseInt(x.trim(), 10) || 0)
    .filter(Boolean);
  const topRes = resList.length ? Math.max(...resList) : 0;
  return {
    resolution: topRes,
    resolutionsLabel: String(s.resolutions || topRes || ""),
    size_mb: Math.round((parseInt(s.size || 0) / 1e6) * 100) / 100,
    duration_sec: s.duration || 0,
    codec: s.codecName || (isDash ? "hevc" : "h264"),
    format: isDash ? "DASH" : "MP4",
    isDash,
    vipLocked: s.vipLocked || false,
    url: u,
    videoId: String(s.id || ""),
    signCookie: s.signCookie || "",
    signHeaderKey: s.signHeaderKey || "",
  };
}

const DETAIL_TTL = 30 * 60 * 1000;
const DETAIL_MAX = 300;
const detailCache = new Map();
const detailInflight = new Map();

async function getDetail(detailPath) {
  const e = detailCache.get(detailPath);
  if (e && Date.now() - e.at < DETAIL_TTL) return { ok: true, status: 200, data: e.data };
  const fl = detailInflight.get(detailPath);
  if (fl) return fl;
  const pr = (async () => {
    const ssrUrl = `${SITE}/movies/${encodeURIComponent(detailPath)}`;
    const hdrs = {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml",
      Referer: `${SITE}/`,
    };
    const exits = [];
    const seenEx = new Set();
    for (let i = 0; i < 3; i++) {
      const px = pick(seenEx);
      if (px) { seenEx.add(px); exits.push(px); }
    }
    if (!exits.length) return { ok: false, status: 503, data: null };
    for (const ex of exits) {
      try {
        const r = await fetchWithExit(ssrUrl, { headers: hdrs, timeoutMs: 2200 }, ex);
        if (r && r.ok && r.text) {
          const parsed = parseSsrSubject(r.text);
          if (parsed && parsed.data?.subject) {
            if (!detailCache.has(detailPath) && detailCache.size >= DETAIL_MAX) {
              detailCache.delete(detailCache.keys().next().value);
            }
            detailCache.set(detailPath, { at: Date.now(), data: parsed.data });
            return { ok: true, status: 200, data: parsed.data };
          }
          if (r.text.length < 1024) break; // empty/180B stub — no need to retry on second exit
        }
      } catch {
        // try next exit
      }
    }
    return { ok: false, status: 502, data: null };
  })();
  detailInflight.set(detailPath, pr);
  try { return await pr; } finally {
    if (detailInflight.get(detailPath) === pr) detailInflight.delete(detailPath);
  }
}

const STREAM_MTX_TTL = 15 * 60 * 1000;
const STREAM_MTX_MAX = 400;
const matrixStreamCache = new Map();
const matrixStreamInflight = new Map();

export async function run(params) {
  const detailPath = String(params.id || params.detailPath || "").trim();
  const season = parseInt(params.season) || 0;
  const episode = parseInt(params.episode) || 0;
  const wantSubs = params.wantSubs !== false;

  if (!detailPath) {
    return {
      status: 400,
      body: {
        error: "Missing id parameter. Example: /api/episode-matrix?id=dandadan-cILcsymG0R1&season=1&episode=1",
      },
    };
  }

  const detail = await getDetail(detailPath);
  let subject = detail.ok && detail.data ? detail.data.subject : null;
  let detailFallback = false;
  if (!subject && params.subjectId) {
    const guessTv = season > 0 || episode > 0;
    subject = {
      subjectId: String(params.subjectId),
      title: String(params.title || detailPath.replace(/-[A-Za-z0-9]{8,}$/, "").replace(/-/g, " ")),
      subjectType: guessTv ? 2 : 1,
      dubs: [],
    };
    detailFallback = true;
  }
  if (!subject) {
    return {
      status: detail.status || 502,
      body: { error: `Upstream returned ${detail.status || 0}`, detailPath },
    };
  }

  const dubsRaw = (subject.dubs || []).filter((d) => d.type === 0 && d.detailPath);
  const dubs = dubsRaw.length > 0
    ? dubsRaw
    : [
        {
          subjectId: String(subject.subjectId),
          lanName: "",
          lanCode: "",
          original: true,
          type: 0,
          detailPath,
        },
      ];

  const isTv = subject.subjectType === 2;
  const se = isTv ? Math.max(season, 1) : 0;
  const ep = isTv ? Math.max(episode, 1) : 0;
  const seasons = (detail.data && detail.data.resource && detail.data.resource.seasons) || [];
  const seasonInfo = isTv && seasons.length > 0 ? seasons.find((s) => s.se === se) || null : null;

  const smKey = `${detailPath}:${se}:${ep}`;
  const smHit = matrixStreamCache.get(smKey);
  let streamResults;
  if (smHit && Date.now() - smHit.at < STREAM_MTX_TTL) {
    streamResults = smHit.streamResults;
  } else {
    let smPr = matrixStreamInflight.get(smKey);
    if (!smPr) {
      smPr = Promise.all(
        dubs.map((d) =>
          variantStreams(String(d.subjectId || subject.subjectId), d.detailPath, se, ep).then(
            (streams) => ({ dub: d, streams })
          )
        )
      ).then((rows) => {
        if (rows.some((r) => r.streams.length > 0)) {
          if (!matrixStreamCache.has(smKey) && matrixStreamCache.size >= STREAM_MTX_MAX) {
            matrixStreamCache.delete(matrixStreamCache.keys().next().value);
          }
          matrixStreamCache.set(smKey, { at: Date.now(), streamResults: rows });
        }
        return rows;
      });
      matrixStreamInflight.set(smKey, smPr);
      smPr.finally(() => { if (matrixStreamInflight.get(smKey) === smPr) matrixStreamInflight.delete(smKey); });
    }
    streamResults = await smPr;
  }

  const subtitles = [];
  if (wantSubs) {
    const captionVariants = streamResults
      .filter((r) => r.streams.length > 0)
      .sort((a, b) => (b.dub.original ? 1 : 0) - (a.dub.original ? 1 : 0));
    if (captionVariants.length > 0) {
      const capMs = Math.max(200, Number(params.subsMaxMs || process.env.NX_CAP_MS || 0) || 900);
      const capP = Promise.all(
        captionVariants.map((r) => {
          const free = r.streams
            .filter((s) => s.url && !s.vipLocked)
            .sort((a, b) => (parseInt(b.resolutions || b.resolution || 0) || 0) - (parseInt(a.resolutions || a.resolution || 0) || 0));
          const chosen = free[0] || r.streams[0];
          return variantCaptions(
            String(r.dub.subjectId || subject.subjectId),
            r.dub.detailPath,
            se,
            ep,
            String(chosen?.id || "")
          );
        })
      ).catch(() => []);
      let capTmr = null;
      const captionLists = await Promise.race([
        capP,
        new Promise((r) => { capTmr = setTimeout(() => r([]), capMs); }),
      ]).finally(() => { if (capTmr) clearTimeout(capTmr); });
      const seenLan = new Set();
      for (const list of captionLists) {
        for (const cap of list) {
          const key = (cap.lanName || cap.lanCode || "").toLowerCase();
          if (!key || seenLan.has(key)) continue;
          seenLan.add(key);
          subtitles.push(cap);
        }
      }
    }
  }

  const languages = streamResults
    .filter((r) => r.streams.length > 0)
    .map((r) => ({
      lanName: r.dub.lanName || "",
      lanCode: r.dub.lanCode || "",
      original: !!r.dub.original,
      kind: r.dub.original ? "original" : "dub",
      detailPath: r.dub.detailPath,
      subjectId: String(r.dub.subjectId || ""),
      qualities: r.streams
        .map(normQuality)
        .filter((q) => q.url && !q.vipLocked)
        .sort((a, b) => (a.isDash === b.isDash ? b.resolution - a.resolution : a.isDash ? 1 : -1)),
    }))
    .filter((l) => l.qualities.length > 0);

  if (detailFallback && languages.length === 0) {
    return {
      status: detail.status || 502,
      body: { error: `Upstream returned ${detail.status || 0}`, detailPath },
    };
  }

  return {
    status: 200,
    body: {
      title: subject.title || "",
      detailPath,
      subjectType: subject.subjectType,
      type: isTv ? "tv" : "movie",
      season: isTv ? se : 0,
      episode: isTv ? ep : 0,
      seasonInfo: seasonInfo
        ? {
            season: seasonInfo.se,
            maxEp: seasonInfo.maxEp,
            resolutions: seasonInfo.resolutions?.map((r) => r.resolution) || [],
          }
        : null,
      languageCount: languages.length,
      languages,
      subtitleCount: subtitles.length,
      subtitles,
      fetchedAt: Math.floor(Date.now() / 1000),
      ttlHint: 7200,
    },
  };
}
