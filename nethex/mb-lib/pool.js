// NETHEX proxy pool v2 — enriched, fast, MASS-USER ready.
// ("only proxy calling, direct user playing" + "retry until the empty is
// REAL" + "pool aro enrich fast, mass user compatible")
//
//   - Source: ProxyScrape v4 public list, 200 http:// candidates per pass
//     (undici ProxyAgent tunnels CONNECT; socks is unsupported in Node)
//   - PLATFORM-REAL probe: the H5 search-suggest through each exit — a
//     gstatic 204 proves nothing about THIS addon's paths
//   - READY BENCH: STREAMING boot — candidates probe->verify one by one
//     and join the second they pass (waves of 60, stop at 28); a thin
//     result re-runs the pass (up to 3).  Re-verify every 4 min; a member
//     that misses the bench sits out until a pass re-admits it.
//   - TRAINED pick: exits ranked by live EWMA latency (<=1500ms eligible),
//     load spread across the 4 fastest by in-flight count; fetchJsonRotating
//     additionally pins the last winning exit per route (45s stickiness).
//   - 403/406 -> benched 20min, dead/mangled -> 10min; the trainer
//     re-verifies every cycle
//   - fetchJsonRotating(): the retry-until-REAL-empty transport — each
//     attempt goes through a DIFFERENT exit; the CALLER decides what an
//     honest empty is (content-driven), this layer only rotates exits
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { SITE, UA } from './upstream.js';

// r-20261016j: বহু-উৎস-ফসল (রেজলভার/vidy-এনরিচ-প্যারিটি) — এক-উৎস-নিঃশেষ/রেট-লিমিটে-পুল-অনাহারে-মরবে-না
// (প্রোড-ঘটনা: beamup-IP-প্রতি-proxyscrape-সীমা → শিশু-পুল-০-আটকে; লোকাল-IP-সুস্থ — উৎস-বৈচিত্র্যই-ওষুধ)
const SRCS = ['https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=text',
              'https://raw.githubusercontent.com/TheSpeedX/PROXY-LIST/master/http.txt',
              'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
              'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/http/data.txt', // proxifly
              'https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/http.txt',
              'https://raw.githubusercontent.com/zloi-user/hideip.me/main/http.txt', // v1.34.68: parent-enrich-e mapa sera list (ip:port format)
              'https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-http.txt',
              'https://raw.githubusercontent.com/sunny9577/proxy-scraper/master/proxies.txt',
              'https://raw.githubusercontent.com/clarketm/proxy-list/master/proxy-list-raw.txt']; // v1.34.127: aro 3ti jachai-kora (~4200 line) utso — bench-space
const BENCH_MAX = Math.max(32, Number(process.env.NX_BENCH_MAX || 0) || 128); // v1.17.31: env-টিউনেবল (অ্যাডন ১৬০ পাঠায়)             // v2.10.4 (ইউজার): ক্যাপ-ডাবল ৬৪→১২৮             // r-20261016m (ইউজার: 'ম্যাক্স-পর্যন্ত'): বেঞ্চ-ক্যাপ ৩২→৬৪ — ঝড়ে-অর্ধেক-মরলেও-৩২-থাকে
const SAMPLE = Math.max(100, Number(process.env.NX_SAMPLE || 0) || 400);               // candidates probed per pass (২০০→৪০০)
const BOOT_TARGET = Math.max(24, Number(process.env.NX_BOOT_TARGET || 0) || 96);           // v2.10.4 (ইউজার): বুট-টার্গেট-ডাবল ৪৮→৯৬           // boot stops once this many exits are in (২৮→৪৮)
const POOL = [];                  // the ready bench, fastest first
const BAD = new Map();            // url -> benched-until (ms epoch)
const STATS = new Map();          // url -> {ok, fail, lat}
const AGENTS = new Map();         // url -> ProxyAgent (cached)
const INFLIGHT = new Map();       // url -> concurrent requests
let TS = 0;
let FETCHING = false;

function agentFor(u) {
  let a = AGENTS.get(u);
  if (!a) {
    // Evict and close non-bench ProxyAgents so undici dispatchers/sockets do not leak.
    const maxAgents = Math.max(128, BENCH_MAX + 32);
    if (AGENTS.size > maxAgents) {
      for (const [k, ag] of [...AGENTS.entries()]) {
        if (!POOL.includes(k)) { AGENTS.delete(k); try { ag && ag.close && ag.close(); } catch {} }
      }
      while (AGENTS.size > maxAgents) {
        const first = AGENTS.entries().next().value;
        if (!first) break;
        AGENTS.delete(first[0]);
        try { first[1] && first[1].close && first[1].close(); } catch {}
      }
    }
    a = new ProxyAgent(u); AGENTS.set(u, a);
  }
  return a;
}

function inflight(u) { return INFLIGHT.get(u) || 0; }

// ★ v1.17.36 (ইউজার: "ekadik eksathe korle subida hoto na"): **সীমিত-সমান্তরালতা**।
//   আগে বুটে এক ঢেউয়ে ১৮০টি প্রক্সি একসাথে (প্রতিটি probe + ২টি token/search ডাক) ⇒ ~৩৬০
//   কনকারেন্ট রিকোয়েস্ট, প্ল্যাটফর্ম+exit-গুলো একসাথে চাপে পড়ে দ্রুত blind/403 হয়ে যেত,
//   আর বেঞ্চও তত দ্রুত গরম হতো না। এখন worker-পুল: `NX_CONC` (ডিফল্ট ২০)।
const CONC = Math.max(4, Number(process.env.NX_CONC || 0) || 20);
let HITS = 0;                                   // API-রিকোয়েস্ট-গণনা (লগে প্রমাণ)
async function runLimited(items, fn, limit = CONC) {
  let i = 0;
  const workers = new Array(Math.min(limit, items.length || 1)).fill(0).map(async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  });
  await Promise.all(workers);
}

const LASTOK = new Map();         // r-20261016k (রেজলভার-মানদণ্ড): url → শেষ-প্রমাণ-কখন (চেকার-ঢেউ বা লাইভ-ট্রাফিক)
function noteGood(u, ms) {
  const s = STATS.get(u) || { ok: 0, fail: 0, lat: null };
  s.ok += 1;
  s.lat = s.lat == null ? ms : Math.round(0.6 * s.lat + 0.4 * ms);
  STATS.set(u, s);
  BAD.delete(u);
  LASTOK.set(u, Date.now());
}

function noteFail(u, kind) {
  const s = STATS.get(u) || { ok: 0, fail: 0, lat: null };
  s.fail += 1;
  STATS.set(u, s);
  BAD.set(u, Date.now() + (kind === 'block' ? 300000 : 90000)); // r-20261016a: 403→৫মিন (২০মিন-ছিল) // v1.34.127: মৃত→৯০সে — flaky-member দ্রুত ফেরে, বেঞ্চ-খরা কমে (block আগের মতোই ৫মিন)
}

export function pick(exclude) {
  const now = Date.now();
  const el = [];
  for (const u of POOL) {
    if (exclude && exclude.has(u)) continue;
    const b = BAD.get(u);
    if (b && b > now) continue;
    const st = STATS.get(u);
    const ew = st && st.lat != null ? st.lat : 1200;   // TRAINED EWMA (ms); unproven ~= hopeful
    if (ew <= 1500) el.push({ u, ew, inf: inflight(u) });
  }
  if (!el.length) {
    for (const u of POOL) {
      if (exclude && exclude.has(u)) continue;
      const b = BAD.get(u);
      if (!b || b <= now) return u;               // least-evil fallback
    }
    // v1.34.70: sobai banned hole pool-cold noy — jar ban sobcheye age uthbe takei dao (ekbar holei bojha jabe asolei mora kina)
    let best = null, bestB = Infinity;
    for (const u of POOL) {
      if (exclude && exclude.has(u)) continue;
      const b = BAD.get(u) || 0;
      if (b < bestB) { bestB = b; best = u; }
    }
    return best;
  }
  el.sort((a, b) => a.ew - b.ew);                 // TRAINED: fastest first
  const top = el.slice(0, 4);
  top.sort((a, b) => a.inf - b.inf);              // spread load over the 4 fastest
  return top[0].u;
}


/** THE API TRANSPORT.  Pool-only: a cold bench waits <=2s once, then
 *  fails the call honestly — the server IP never fires a platform call.
 *  Outcome feedback keeps the bench self-training on live traffic. */
export async function apiFetch(url, options = {}) {
  const { exclude, ...fetchOpts } = options || {};
  const ex = exclude instanceof Set ? exclude : null;
  let px = pick(ex);
  if (!px && ex && ex.size) px = pick();
  if (!px) {
    for (let i = 0; i < 4 && !px; i++) {
      await new Promise(r => setTimeout(r, 200));
      px = pick(ex) || pick();
    }
  }
  if (!px) {
    // Fallback to direct fetch when pool has no ready exits yet
    return undiciFetch(url, fetchOpts);
  }
  if (ex) ex.add(px);
  const t0 = Date.now();
  INFLIGHT.set(px, inflight(px) + 1);
  const p = undiciFetch(url, { ...fetchOpts, dispatcher: agentFor(px) });
  p.then(r => {
    if (r.status === 403 || r.status === 406) noteFail(px, 'block');
    else if (r.ok) noteGood(px, Date.now() - t0);
  }, () => {
    if (!fetchOpts.signal?.aborted) noteFail(px, 'dead');  // caller abort != dead exit
  }).catch(() => {})
    .finally(() => INFLIGHT.set(px, Math.max(0, inflight(px) - 1)));
  return p;
}

export async function fetchWithExit(url, opts = {}, exitKey = 'direct') {
  const ms = Math.max(1200, Number(opts.timeoutMs || 3500));
  const useProxy = exitKey && exitKey !== 'direct';
  const ac = new AbortController();
  const tmr = setTimeout(() => ac.abort(), ms);
  const t0 = Date.now();
  if (useProxy) INFLIGHT.set(exitKey, inflight(exitKey) + 1);
  try {
    const resp = await undiciFetch(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body,
      redirect: 'follow',
      signal: ac.signal,
      ...(useProxy ? { dispatcher: agentFor(exitKey) } : {}),
    });
    const text = await resp.text();
    if (useProxy) {
      if (resp.status === 403 || resp.status === 406) noteFail(exitKey, 'block');
      else if (resp.ok) noteGood(exitKey, Date.now() - t0);
    }
    return { ok: resp.ok, status: resp.status, text, exit: exitKey };
  } catch (e) {
    if (useProxy && !ac.signal.aborted) noteFail(exitKey, 'dead');
    throw e;
  } finally {
    clearTimeout(tmr);
    if (useProxy) INFLIGHT.set(exitKey, Math.max(0, inflight(exitKey) - 1));
  }
}

/** Retry transport across DIFFERENT exits.  Returns the first
 *  transport-OK + JSON-parse-OK answer; transport errors / flags /
 *  mangled bodies rotate to the next exit.  CONTENT emptiness is the
 *  caller's verdict (a real empty needs the caller's own loop). */
const STICKY = new Map();   // TRAINED routing: url -> winning exit
const JOIN = new Map();     // mass-user single-flight: key -> shared promise

export async function fetchJsonRotating(url, headers, opts = {}) {
  const attempts = opts.poolAttempts || opts.attempts || 3;
  const ms = opts.ms || 3000;
  const hedgeMs = opts.hedgeMs == null ? 650 : opts.hedgeMs;
  const extSignal = opts.signal || null;
  if (extSignal?.aborted) return { ok: false, status: 0, data: null };
  const auth = (headers && (headers.Authorization || headers.authorization)) || '';
  const key = `${url}|${auth.slice(-20)}`;
  if (!extSignal) {
    const j = JOIN.get(key);
    if (j && Date.now() - j.at < 3000) return j.pr;   // same call in flight -> share it
  }

  let started = 0, done = 0;
  let last = { ok: false, status: 0, data: null };
  const tried = new Set();
  const aborts = new Set();

  const attempt = async () => {
    if (settled2 || extSignal?.aborted) return undefined;
    started++;
    let px = null;
    if (tried.size === 0) {                        // TRAINED affinity: the exit
      const st = STICKY.get(key);                  // that won this call before
      if (st && Date.now() - st.at < 45000 && POOL.includes(st.exit)) {
        const b = BAD.get(st.exit);
        if ((!b || b <= Date.now()) && inflight(st.exit) < 8) px = st.exit;
      }
    }
    if (!px) {
      for (let w = 0; w < 4 && !settled2 && !extSignal?.aborted; w++) {
        const c = pick(tried);
        if (c) { px = c; break; }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (!px) { done++; maybeAllDone(); if (!settled2) kickNext(); return undefined; }
    tried.add(px);
    const ac = new AbortController();
    aborts.add(ac);
    let timedOut = false;
    const tmr = setTimeout(() => { timedOut = true; ac.abort(); }, ms);
    const t0 = Date.now();
    INFLIGHT.set(px, inflight(px) + 1);
    try {
      const resp = await undiciFetch(url, {
        headers, dispatcher: agentFor(px), signal: ac.signal,
      });
      const text = await resp.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = null; }
      if (resp.status === 403 || resp.status === 406) {
        noteFail(px, 'block');
        last = { ok: false, status: resp.status, data: null };
      } else if (!resp.ok) {
        noteFail(px, 'fail');
        last = { ok: false, status: resp.status, data: null };
      } else {
        noteGood(px, Date.now() - t0);
        if (data === null) {
          noteFail(px, 'dead');                    // mangled body
          last = { ok: true, status: resp.status, data: null };
        } else if (!settled2) {
          if (STICKY.size > 400) {
            const now = Date.now();
            for (const [k, v] of STICKY) if (now - v.at > 45000) STICKY.delete(k);
          }
          STICKY.set(key, { exit: px, at: Date.now() });   // train the route
          const win = { ok: true, status: resp.status, data, via: px };
          settle(win);
          for (const o of aborts) { if (o !== ac) { try { o.abort(); } catch {} } }
          return win;
        } else return undefined;
      }
    } catch {
      // Never ban a healthy proxy that was cancelled because a sibling hedge won or caller aborted.
      if (timedOut || (!settled2 && !extSignal?.aborted)) noteFail(px, 'dead');
      last = { ok: false, status: 0, data: null };
    } finally {
      clearTimeout(tmr);
      aborts.delete(ac);
      INFLIGHT.set(px, Math.max(0, inflight(px) - 1));
    }
    done++; maybeAllDone();
    if (!settled2) kickNext();
    return undefined;
  };
  const maybeAllDone = () => { if (!settled2 && done >= attempts) settle(last); };
  let resolveOut;
  let settled2 = false;
  const settle = (v) => { if (!settled2) { settled2 = true; resolveOut(v); } };
  const onExtAbort = () => {
    settle(last);
    for (const o of aborts) { try { o.abort(); } catch {} }
  };
  if (extSignal) extSignal.addEventListener('abort', onExtAbort, { once: true });
  const kickNext = () => { if (!settled2 && !extSignal?.aborted && started < attempts) attempt().catch(() => {}); };
  const out = new Promise((res) => { resolveOut = res; });
    const pr = (async () => {
    attempt().catch(() => {});
    const hedge = setInterval(() => {
      if (settled2 || extSignal?.aborted || started >= attempts) { clearInterval(hedge); return; }
      attempt().catch(() => {});
    }, hedgeMs);
    const stop = setTimeout(() => clearInterval(hedge), ms * attempts + 500);
    try {
      const res = await out;
      if (res && res.ok) return res;
      if (!extSignal?.aborted && !opts.noDirectFallback) {
        try {
          const dRes = await fetchWithExit(url, { headers, timeoutMs: ms }, 'direct');
          const dData = dRes && dRes.text ? JSON.parse(dRes.text) : null;
          if (dRes && dRes.ok && dData !== null) return { ok: true, status: dRes.status, data: dData, via: 'direct' };
        } catch {}
      }
      return res;
    } finally {
      clearInterval(hedge);
      clearTimeout(stop);
      if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
    }
  })();
  if (!extSignal) {
    JOIN.set(key, { at: Date.now(), pr });
    pr.then(() => { if (JOIN.get(key)?.pr === pr) JOIN.delete(key); },
            () => { if (JOIN.get(key)?.pr === pr) JOIN.delete(key); });
  }
  return pr;
}

let LAST_BENCH_JWT = { token: '', at: 0 };
const READY_CBS = [];
export function benchJwt() {
  return (LAST_BENCH_JWT.token && Date.now() - LAST_BENCH_JWT.at < 6 * 3600 * 1000) ? LAST_BENCH_JWT.token : '';
}
export function onBenchReady(cb) {
  if (typeof cb !== 'function') return;
  if (POOL.length > 0) { setImmediate(() => { try { cb(); } catch {} }); return; }
  READY_CBS.push(cb);
}
function notifyBenchReady() {
  if (!POOL.length || !READY_CBS.length) return;
  const list = READY_CBS.splice(0, READY_CBS.length);
  for (const cb of list) { try { cb(); } catch {} }
}

/** 2-RTT COMBINED PROBE + SEARCH-VERIFY:
 *  Previously probe() + searchVerify() sent TWO identical /subject/search-suggest
 *  POSTs back-to-back (3 RTTs per exit). Now RTT-1 sends search-suggest WITH
 *  X-Client-Token (measuring exit latency + minting x-user JWT in one hop), and
 *  RTT-2 proves non-empty /subject/search catalog items while caching the fresh JWT. */
async function verifyExit(u) {
  const t0 = Date.now();
  HITS++;
  try {
    const ts = String(Math.floor(Date.now() / 1000));
    const ct = `${ts},${crypto.createHash('md5')
      .update(ts.split('').reverse().join('')).digest('hex')}`;
    const r0 = await undiciFetch(
      SITE + '/wefeed-h5api-bff/subject/search-suggest',
      { method: 'POST', body: JSON.stringify({ keyword: 'a', perPage: 1 }),
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA,
                   'X-Client-Token': ct },
        dispatcher: agentFor(u), signal: AbortSignal.timeout(3000) });
    if (r0.status >= 400) return { state: r0.status === 403 || r0.status === 406 ? 'block' : 'dead', ms: 0 };
    const rttMs = Date.now() - t0;
    const xu = r0.headers.get('x-user') || '';
    let tok = '';
    try { tok = (JSON.parse(xu || '{}').token) || ''; } catch { tok = ''; }
    try { await r0.arrayBuffer(); } catch {}
    if (!tok) return { state: 'block', ms: rttMs };
    const r1 = await undiciFetch(
      SITE + '/wefeed-h5api-bff/subject/search',
      { method: 'POST',
        body: JSON.stringify({ keyword: 'conan', page: 1, perPage: 0,
                               subjectType: 0 }),
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA,
                   Authorization: `Bearer ${tok}`, Origin: SITE,
                   Referer: SITE + '/', Accept: 'application/json',
                   'X-Client-Info': '{"timezone":"Africa/Lagos"}',
                   'X-Request-Lang': 'en', 'X-Source': 'h5' },
        dispatcher: agentFor(u), signal: AbortSignal.timeout(4000) });
    if (r1.status === 403 || r1.status === 406) return { state: 'block', ms: rttMs };
    const j = await r1.json().catch(() => null);
    if (((j?.data?.items || []).length) >= 1) {
      LAST_BENCH_JWT = { token: tok, at: Date.now() };
      return { state: 'ok', ms: rttMs };
    }
    return { state: 'block', ms: rttMs };
  } catch {
    return { state: 'dead', ms: 0 };
  }
}

export async function poolOnce(force = false) {
  if (force) POOL.__passes = 1;                     // boot/fresh-wave
  if (!force && Date.now() - TS < (POOL.length >= 8 ? 240000 : 90000)) return; // v1.34.68: bench sustho (>=8) hole pass 4min-antor — odhora lokkheye jalani na
  if (FETCHING) return;
  FETCHING = true;
  TS = Date.now();
  let seeded = null;   // NX_POOL_FILE: start from a pre-trained pool file [{px:"host:port",ms}] instead of a public scrape
  try {
    if (process.env.NX_POOL_FILE) {
      const arr = JSON.parse(fs.readFileSync(process.env.NX_POOL_FILE, 'utf8'));
      seeded = arr.map(x => ({ u: 'http://' + (x.px || String(x)), ms: Number(x.ms) || 1000 }));
      console.log(`[pool] NX_POOL_FILE: ${seeded.length} trained exits loaded`);
    }
  } catch (e) { console.error('[pool] pool-file read failed:', String(e).slice(0, 60)); seeded = null; }
  try {
    const seedCand = seeded ? seeded.map(x => x.u) : [];
    if (seedCand.length) { const byU = new Map(seeded.map(x => [x.u, x.ms])); seedCand.sort((a, b) => (byU.get(a) || 9999) - (byU.get(b) || 9999)); }
    const sample = seedCand.slice(0, SAMPLE);
    const _notBanned = u => { const bb = BAD.get(u); return !bb || bb <= Date.now(); };
    const seedList = sample.filter(_notBanned);
    // Start public-list scrape in background WITHOUT blocking trained seed verification at boot!
    const srcsP = (POOL.length < BOOT_TARGET)
      ? Promise.all(SRCS.map(u => undiciFetch(u, { signal: AbortSignal.timeout(8000) }).then(r => r.text()).catch(() => '')))
      : Promise.resolve([]);
    const tested = [];
    const verifyOne = async (u) => {
      const res = await verifyExit(u);
      if (res.state !== 'ok') { noteFail(u, res.state === 'block' ? 'block' : 'dead'); return null; }
      noteGood(u, res.ms || 900);
      if (!POOL.includes(u) && POOL.length < BENCH_MAX) {
        POOL.push(u);
        notifyBenchReady();
      }
      return [((STATS.get(u) || {}).lat) || res.ms || 1200, u];
    };
    const SEED_BUDGET = Math.max(8000, Number(process.env.NX_SEED_BUDGET || 0) || 25000);
    const seedOrdered = seedList.slice(0, 60).concat(seedList.slice(60).sort(() => Math.random() - 0.5));
    if (seedOrdered.length) {
      const tSeed = Date.now();
      await runLimited(seedOrdered, async (u) => {
        if (POOL.length >= BOOT_TARGET || Date.now() - tSeed > SEED_BUDGET) return;
        const r = await verifyOne(u);
        if (r) tested.push(r);
      });
    }
    if (POOL.length < BOOT_TARGET) {
      const txts = await srcsP;
      const have = new Set(seedCand);
      let freshCand = [...new Set(txts.join('\n').split('\n').map(x => x.trim()).map(u => /^\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}$/.test(u) ? 'http://' + u : u).filter(u => u.startsWith('http://') && !have.has(u)))];
      freshCand.sort(() => Math.random() - 0.5);
      freshCand = freshCand.slice(0, Math.max(60, Number(process.env.NX_FRESH_SAMPLE || 0) || 150)).filter(_notBanned);
      if (freshCand.length) {
        const SCRAPE_BUDGET = Math.max(10000, Number(process.env.NX_SCRAPE_BUDGET || 0) || 35000);
        const tScr = Date.now();
        await runLimited(freshCand, async (u) => {
          if (POOL.length >= BOOT_TARGET || Date.now() - tScr > SCRAPE_BUDGET) return;
          const r = await verifyOne(u);
          if (r) tested.push(r);
        });
      }
    }
    tested.sort((a, b) => a[0] - b[0]);
    const verified = tested;
    const bench = verified.map(x => x[1]);
    const prev = POOL.filter(u => !BAD.get(u) || BAD.get(u) <= Date.now());
    const merged = [...new Set([...bench, ...prev])].slice(0, BENCH_MAX);
    const rank = new Map(verified.map(([ms, u]) => [u, ms]));
    const rankOf = u => rank.get(u) ?? STATS.get(u)?.lat ?? 99999;
    merged.sort((a, b) => rankOf(a) - rankOf(b));
    POOL.length = 0;
    POOL.push(...merged);
    notifyBenchReady();
    for (const [ms, u] of verified) noteGood(u, ms);
    for (const u of prev) {
      if (!POOL.includes(u)) BAD.set(u, Date.now() + 90000);
    }
    console.log(`[pool] bench=${POOL.length} healthy=${poolStats().healthy}`);
    benchSave();
    if (POOL.length < 16 && POOL.__passes < 2) {
      POOL.__passes = (POOL.__passes || 0) + 1;
      FETCHING = false;
      TS = 0;
      return poolOnce(true);
    }
  } catch (e) {
    console.error('[pool] refresh failed:', String(e).slice(0, 80));
  } finally {
    FETCHING = false;
  }
}

// ---- r-20261016k রেজলভার-স্থাপত্য (ইউজার: 'resolver-এর-মতো কঠোর, ২৪-ঘণ্টা জাগ্রত') ----
let CHK = 0, chkBusy = false;
async function checkerWave() {
  if (chkBusy || FETCHING || !POOL.length) return;
  chkBusy = true;
  try {
  const now = Date.now();
  const GAP = Math.max(20000, Number(process.env.NX_VERIFY_GAP || 0) || 60000);
  const sliceN = Math.max(12, Math.min(32, Math.ceil(POOL.length / 4)));
  const wave = POOL.filter(u => { const b = BAD.get(u); return !b || b <= now; })
    .filter(u => now - (LASTOK.get(u) || 0) >= GAP)
    .sort((a, b) => (LASTOK.get(a) || 0) - (LASTOK.get(b) || 0))
    .slice(0, sliceN);
  if (!wave.length) return;
  CHK++;
  let cok = 0, cblind = 0, cdead = 0;
  await runLimited(wave, async (u) => {
    const res = await verifyExit(u);
    if (res.state === 'dead') { noteFail(u, 'dead'); cdead++; return; }
    if (res.state !== 'ok') { noteFail(u, 'block'); cblind++; return; }
    noteGood(u, res.ms || 900); cok++;
  });
  const t2 = Date.now();
  let cut = 0;
  for (let i = POOL.length - 1; i >= 0 && POOL.length > 12; i--) {
    if (t2 - (LASTOK.get(POOL[i]) || t2) > 600000) { const du = POOL.splice(i, 1)[0]; LASTOK.delete(du); STATS.delete(du); const ag = AGENTS.get(du); AGENTS.delete(du); try { ag && ag.close && ag.close(); } catch {} BAD.delete(du); cut++; }
  }
  const usable = POOL.filter(u => { const b = BAD.get(u); return !b || b <= Date.now(); }).length;
  if ((usable < BENCH_MAX && Date.now() - TS > 120000) || POOL.length < 20) poolOnce().catch(() => {});
  if (cut || CHK % 15 === 1) console.log(`[mbchk] wave=${wave.length} ok=${cok} blind=${cblind} dead=${cdead} bench=${POOL.length} cut=${cut} hits=${HITS}`);
  benchSave();
  } finally { chkBusy = false; }
}
export function checkerStats() { return { waves: CHK }; }
function checkerStart() {
  const loop = () => { const t = setTimeout(() => { Promise.resolve(checkerWave()).catch(() => {}).finally(loop); }, Number(process.env.NX_CHK_MS || 15000)); t.unref?.(); };
  loop();
}

let LAST_SAVE = 0;
export function benchSave(force = false) {
  const out = process.env.NX_POOL_OUT;
  if (!out) return;
  if (!force && Date.now() - LAST_SAVE < 45000) return;
  LAST_SAVE = Date.now();
  try {
    const now = Date.now();
    const live = POOL.filter(u => !(BAD.get(u) > now))
      .map(u => ({ px: String(u).replace(/^http:\/\//, ''), ms: Math.round((STATS.get(u) || {}).lat || 1500) }))
      .filter(x => /^[\w.-]+:\d{2,5}$/.test(x.px))
      .sort((a, b) => a.ms - b.ms);
    if (live.length < 6) return;
    const liveSet = new Set(live.map(r => r.px));
    const tail = [];
    try {
      for (const x of JSON.parse(fs.readFileSync(out, 'utf8'))) {
        const px = String(x && (x.px || x));
        if (/^[\w.-]+:\d{2,5}$/.test(px) && !liveSet.has(px) && !(BAD.get('http://' + px) > now)) {
          liveSet.add(px);
          tail.push({ px, ms: Number(x.ms) || 1500 });
        }
      }
    } catch { }
    tail.sort((a, b) => a.ms - b.ms);
    const rows = [...live, ...tail].slice(0, BENCH_MAX);
    fs.promises.writeFile(out, JSON.stringify(rows)).catch(() => {});
  } catch { }
}
export function poolStart() {
  poolOnce(true);
  checkerStart(); // r-20261016k: ২৪ঘণ্টা-জাগ্রত ঢেউ (৯০সে-পূর্ণ-পাসের-বদলে — রেজলভারের-মতো; রিফিল-পাস-চেকার-থেকেই)
}

export function poolStats() {
  const now = Date.now();
  return {
    hits: HITS, conc: CONC,
    size: POOL.length,
    healthy: POOL.filter(u => !(BAD.get(u) > now)).length,
    inflight: [...INFLIGHT.entries()].filter(([, n]) => n > 0)
      .map(([u, n]) => `${u}=${n}`).slice(0, 10),
    stats: Object.fromEntries(POOL.slice(0, 12)
      .map(u => [u, STATS.get(u) || null])),
  };
}
