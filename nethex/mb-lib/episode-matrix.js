// Episode-matrix core: GET /api/episode-matrix?id=<detailPath>&season=1&episode=1
// The composite endpoint for multi-language clients: the FULL language matrix
// for one episode (or a whole movie) in a single call.
//   - one entry per dub variant (Original Audio + every language dub), each
//     with its own playable qualities (resolution/size/url)
//   - the AGGREGATED subtitle set: captions collected from every variant that
//     has streams, deduped per language (the Original Audio variant usually
//     carries the richest caption set while dub variants carry none; the
//     union is returned once so clients get every language in one call)
//   - ttlHint: seconds the returned CDN urls stay valid (video sign urls
//     live for hours, caption urls for days; a conservative 2h is advertised)
//
// For movies omit season/episode - the same language matrix is returned
// without episode routing.
//
// All dub variants of an entry share the BFF subject model: each variant is
// its own subject with its own subjectId/detailPath, and /subject/play is
// queried per variant with the variant's OWN play URL as referer (the BFF
// validates the referer's detailPath against the requested variant - using
// the base entry's referer returns 0 streams for dub variants). Calls run
// in parallel (typically 2-6 variants).

import { API, SITE, commonHeaders } from "./upstream.js";
import { fetchJsonRotating } from "./pool.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Play streams for one variant; hedges download behind play (380ms) and aborts
 *  the losing leg immediately when play wins. Skips round-2 retry when BOTH
 *  play and download returned valid HTTP-200 empty arrays (e.g. an un-dubbed
 *  episode), so lagging dubs never hold up available Original/English streams. */
async function variantStreams(subjectId, detailPath, season, episode) {
  const referer = `${SITE}/play/${detailPath}`;
  const playUrl = `${API}/wefeed-h5api-bff/subject/play?subjectId=${subjectId}&se=${season}&ep=${episode}&detailPath=${encodeURIComponent(detailPath)}`;
  const dlUrl = `${SITE}/wefeed-h5api-bff/subject/download?subjectId=${subjectId}&se=${season}&ep=${episode}&detailPath=${encodeURIComponent(detailPath)}`;
  const H = commonHeaders(referer);
  let streams = [];
  for (let round = 0; round < 2; round++) {
    const ms = round === 0 ? 2800 : 2400;
    const dlAc = new AbortController();
    let dlPr = null;
    const startDl = () => {
      if (!dlPr) dlPr = fetchJsonRotating(dlUrl, H, { attempts: 2, ms, hedgeMs: 600, signal: dlAc.signal });
      return dlPr;
    };
    const dlTimer = setTimeout(() => { startDl().catch(() => {}); }, 380);
    dlTimer.unref?.();
    const res = await fetchJsonRotating(playUrl, H, { attempts: 2, ms, hedgeMs: 600 });
    clearTimeout(dlTimer);
    const playArr = res.ok && Array.isArray(res.data?.data?.streams) ? res.data.data.streams : null;
    streams = playArr || [];
    if (streams.length > 0) {
      try { dlAc.abort(); } catch {}
      break;
    }
    const res2 = await startDl();
    const dlArr = res2.ok && Array.isArray(res2.data?.data?.downloads) ? res2.data.data.downloads : null;
    streams = dlArr || [];
    if (streams.length > 0 || round === 1) break;
    // Both endpoints returned clean HTTP-200 JSON with 0 files -> genuinely empty dub/ep
    if (playArr !== null && dlArr !== null) break;
    await sleep(120);
  }
  if (process.env.NXDUMP && streams.length) console.error('[NXDUMP] raw:', JSON.stringify(streams).slice(0, 2500));
  return streams;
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
    commonHeaders(referer), { attempts: 2, ms: 3000, hedgeMs: 600 }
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
  // v2.10.5: the BFF sometimes hands out a link whose timestamp is the placeholder
  // "&t=1" — the CDN answers "426 Forbidden" for those, so they must never leave here.
  let u = s.url || "";
  const tm = /[?&]t=(\d+)/.exec(u);
  const tOk = tm && Number(tm[1]) > 1700000000;   // a real unix-seconds stamp
  if (!tOk) u = "";
  return {
    resolution: parseInt(s.resolutions || s.resolution || 0),
    size_mb: Math.round((parseInt(s.size || 0) / 1e6) * 100) / 100,
    duration_sec: s.duration || 0,
    codec: s.codecName || "h264",
    vipLocked: s.vipLocked || false,
    url: u,
    videoId: String(s.id || ""),
    signCookie: s.signCookie || "",       // v2.10.5: the BFF may demand a cookie / signed header
    signHeaderKey: s.signHeaderKey || "",
  };
}

// v2.9.1 DETAIL CACHE + INFLIGHT DEDUPE: every episode of a series re-pays the
// SAME detail round-trip; a 30min cache makes binge navigation near-instant.
const DETAIL_TTL = 30 * 60 * 1000;
const DETAIL_MAX = 300;
const detailCache = new Map();   // detailPath -> { at, data }
const detailInflight = new Map();
async function getDetail(detailPath) {
  const e = detailCache.get(detailPath);
  if (e && Date.now() - e.at < DETAIL_TTL) return { ok: true, status: 200, data: e.data };
  const fl = detailInflight.get(detailPath);
  if (fl) return fl;
  const pr = (async () => {
    let detail = await fetchJsonRotating(
      `${API}/wefeed-h5api-bff/detail?detailPath=${encodeURIComponent(detailPath)}`,
      commonHeaders(), { attempts: 2, ms: 3200, hedgeMs: 650 }
    );
    if (!detail.ok || !detail.data) {
      await sleep(200);
      detail = await fetchJsonRotating(
        `${API}/wefeed-h5api-bff/detail?detailPath=${encodeURIComponent(detailPath)}`,
        commonHeaders(), { attempts: 3, ms: 3200, hedgeMs: 650 }
      );
    }
    if (detail.ok && detail.data) {
      if (!detailCache.has(detailPath) && detailCache.size >= DETAIL_MAX) {
        detailCache.delete(detailCache.keys().next().value);
      }
      detailCache.set(detailPath, { at: Date.now(), data: detail.data });
    }
    return detail;
  })();
  detailInflight.set(detailPath, pr);
  try { return await pr; } finally {
    if (detailInflight.get(detailPath) === pr) detailInflight.delete(detailPath);
  }
}

// v2.10.6 STREAM MATRIX CACHE (15min): /subtitles/ reuses resolved variant
// streams from /stream/ in 0ms without re-hitting /subject/play or /download.
const STREAM_MTX_TTL = 15 * 60 * 1000;
const STREAM_MTX_MAX = 400;
const matrixStreamCache = new Map();   // `${detailPath}:${se}:${ep}` -> { at, streamResults }
const matrixStreamInflight = new Map();

/** Entry point. params: { id, season, episode, wantSubs, subsMaxMs } -> { status, body }. */
export async function run(params) {
  const detailPath = String(params.id || params.detailPath || "").trim();
  const season = parseInt(params.season) || 0; // 0 = movie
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
  if (!detail.ok || !detail.data) {
    return {
      status: detail.status || 502,
      body: { error: `Upstream returned ${detail.status || 0}`, detailPath },
    };
  }
  const subject = detail.data?.data?.subject;
  if (!subject) {
    return { status: 404, body: { error: "Subject not found", detailPath } };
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
  const seasons = detail.data?.data?.resource?.seasons || [];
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

  // Captions: skipped completely when wantSubs === false (/stream/ route) so
  // stream resolution never waits on NX_CAP_MS or burns caption proxy slots.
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
            .sort((a, b) => (b.resolutions || b.resolution || 0) - (a.resolutions || a.resolution || 0));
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

  // Assemble the language matrix (variants without streams are dropped)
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
        .sort((a, b) => b.resolution - a.resolution),
    }))
    .filter((l) => l.qualities.length > 0);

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
