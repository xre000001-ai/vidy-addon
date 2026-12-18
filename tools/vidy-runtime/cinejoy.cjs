'use strict';
// Additive CineJoy (cinejoy.pk) source. No child process, shared proxy trust or video relay.
const fs = require('node:fs'), path = require('node:path');
const { Pool } = require('./cinejoy-pk/src/pool.cjs');
const { Engine, wait, DELIVERY } = require('./cinejoy-pk/src/engine.cjs');
const { Refiller } = require('./cinejoy-pk/src/refill.cjs');
const { Session, UA } = require('./cinejoy-pk/src/transport.cjs');
const { SERVERS } = require('./cinejoy-pk/src/protocol.cjs');
const { safeURL } = require('./cinejoy-pk/src/policy.cjs');
const { Metadata, requestIdentity, bounded } = require('./cinejoy-pk/src/metadata.cjs');
const { PKError, classify, publicError } = require('./cinejoy-pk/src/errors.cjs');
const manifests = require('./cinejoy-pk/src/manifests.cjs');
const REVISION = 'cinejoy-pk-multinode-11'; /* v479→v485 */
const LANGUAGE = {
  en: ['English', 'eng'], eng: ['English', 'eng'], hi: ['Hindi', 'hin'], hin: ['Hindi', 'hin'],
  bn: ['Bengali', 'ben'], ben: ['Bengali', 'ben'], ta: ['Tamil', 'tam'], tam: ['Tamil', 'tam'],
  te: ['Telugu', 'tel'], tel: ['Telugu', 'tel'], ml: ['Malayalam', 'mal'], mal: ['Malayalam', 'mal'],
  kn: ['Kannada', 'kan'], kan: ['Kannada', 'kan'], ja: ['Japanese', 'jpn'], jpn: ['Japanese', 'jpn'],
  ko: ['Korean', 'kor'], kor: ['Korean', 'kor'], zh: ['Chinese', 'zho'], zho: ['Chinese', 'zho'],
  fr: ['French', 'fra'], fra: ['French', 'fra'], es: ['Spanish', 'spa'], spa: ['Spanish', 'spa'],
  de: ['German', 'deu'], deu: ['German', 'deu'], it: ['Italian', 'ita'], ita: ['Italian', 'ita'],
  ar: ['Arabic', 'ara'], ara: ['Arabic', 'ara'], pt: ['Portuguese', 'por'], por: ['Portuguese', 'por'],
  ru: ['Russian', 'rus'], rus: ['Russian', 'rus'], tr: ['Turkish', 'tur'], tur: ['Turkish', 'tur'],
  nl: ['Dutch', 'nld'], pl: ['Polish', 'pol'], uk: ['Ukrainian', 'ukr'], sv: ['Swedish', 'swe'],
  da: ['Danish', 'dan'], no: ['Norwegian', 'nor'], fi: ['Finnish', 'fin'], cs: ['Czech', 'ces'],
  el: ['Greek', 'ell'], hu: ['Hungarian', 'hun'], ro: ['Romanian', 'ron'], id: ['Indonesian', 'ind'],
  vi: ['Vietnamese', 'vie'], th: ['Thai', 'tha'], ur: ['Urdu', 'urd'], fa: ['Persian', 'fas']
};
function cleanConfig(config) {
  const c = config || {}, disabled = c.cj === 0 || c.cj === '0';
  const excluded = Array.isArray(c.cjsrv) ? [...new Set(c.cjsrv.map(s => String(s).toLowerCase()).filter(s => SERVERS.some(x => x.toLowerCase() === s)))] : [];
  const qualities = Array.isArray(c.cjq) ? [...new Set(c.cjq.map(Number).filter(n => [2160, 1080, 720, 480].includes(n)))] : [];
  return { enabled: !disabled, excluded, qualities, servers: disabled ? [] : SERVERS.filter(s => !excluded.includes(s.toLowerCase())) };
}
function subtitles(stream) {
  const out = [], seen = new Set();
  for (const caption of Array.isArray(stream.captions) ? stream.captions : []) {
    try {
      if (!['vtt', 'srt', 'ass', 'ssa'].includes(String(caption.type || '').toLowerCase())) continue;
      const url = safeURL(caption.url), raw = String(caption.language || caption.id || '').toLowerCase().split(/[-_]/)[0];
      const lang = LANGUAGE[raw]?.[1] || (/^[a-z]{3}$/.test(raw) ? raw : 'und');
      if (seen.has(url)) continue;
      seen.add(url); out.push({ id: 'cj-' + String(caption.id || out.length).replace(/[^a-z0-9_-]/ig, '').slice(0, 60), lang, url });
    } catch (_) { /* Ignore invalid caption entries, never alter a signed URL. */ }
  }
  return out;
}
function cardsFor(result, sample, origin, config) {
  const c = cleanConfig(config), out = [], stream = result.streams[0];
  if (!c.servers.includes(result.server)) return out;
  for (const item of manifests.selections(result, origin)) {
    if (c.qualities.length && !c.qualities.includes(item.quality)) continue;
    const langs = [...new Set(item.audio.map(s => {
      const raw = String(s).toLowerCase().split(/[-_]/)[0];
      return LANGUAGE[raw]?.[0] || (Object.values(LANGUAGE).find(v => v[0].toLowerCase() === raw)?.[0]) || '';
    }).filter(Boolean))];
    // Label only: these feeds use original/default audio when no language
    // group is declared. Captions never identify audio; do not alter tracks.
    const audio = langs.length === 1 ? langs[0] : langs.length === 2 ? 'Dual Audio' : langs.length > 2 ? 'Multi Audio' : 'Original Audio';
    const ep = sample.type === 'tv' ? ' \u23e3 S' + sample.season + 'E' + sample.episode + '\n' : '';
    const title = '\u29c9 ' + (sample.title || ('TMDB ' + sample.tmdb)) + (sample.year ? ' | ' + sample.year + ' |' : ' |') + '\n' + ep + ' \u2318 CineJoy \u2317 ' + audio + ' \u2022 ' + result.server;
    const headers = { 'User-Agent': UA, Referer: 'https://cinejoy.pk/', Origin: 'https://cinejoy.pk' };
    out.push({
      name: '\u25a5 ' + (item.quality || 'Auto') + ' \u25a5', title, description: title,
      url: item.url, quality: item.quality ? String(item.quality) : '', _hq: item.quality,
      _src: 'CineJoy', _srv: result.server, _lang: langs.length === 1 ? langs[0].toLowerCase() : '',
      bingeGroup: ['cj', result.server, item.quality || 'auto', item.codecs || 'hls', audio].join('|'),
      behaviorHints: { notWebReady: true, proxyHeaders: { request: headers } }, headers,
      subtitles: subtitles(stream)
    });
  }
  return out;
}
function fallbackSample(identity) {
  // ★ v1.34.442: bare-identity fallback when TMDB metadata is unavailable (rate-limit/down).
  // IMDb-only ids still require the mapping (the protocol queries by TMDB id) → null.
  const id = String((identity && identity.id) || '');
  if (!/^(?:tmdb)?\d{1,10}$/.test(id)) return null;
  const sample = { type: identity.type === 'tv' ? 'tv' : 'movie', tmdb: id.replace(/^tmdb/, ''), imdb: '', title: '', year: '' };
  if (sample.type === 'tv') { sample.season = String(identity.season || 1); sample.episode = String(identity.episode || 1); }
  return sample;
}
class CineJoy {
  constructor({ root = path.resolve(__dirname, '../..'), getMetadataJSON, engine, refiller, env = process.env, log = console.error, candidateSource } = {}) {
    this.root = root; this.env = env; this.log = log; this.engine = engine || null; this.refiller = refiller || null; this.candidateSource = candidateSource || null;
    this.metadata = new Metadata(getMetadataJSON); this.active = new Map(); this.controllers = new Set();
    this.started = false; this.closed = false; this.closing = null; this.initialError = null;
    this.refillTimer = null; this.refillKick = null; this.discoveryTimer = null; this.discoveryKick = null; this.discoveryWork = null; this.discoveryController = null;
    this.events = []; this.requests = 0; this.lastDiscovery = null; this.lifecycle = null;
  }
  bindLifecycle(server, owner = process) {
    if (this.lifecycle || this.closed) return;
    // Do not replace the addon's existing signal/child-process handling. Normal HTTP
    // close drains our work; process exit can only synchronously persist our own pool.
    const onClose = () => this.close().catch(e => this.log('[cinejoy] shutdown: ' + (e.code || e.name)));
    const onExit = () => { try { this.engine?.pool.close(); } catch (_) {} };
    this.lifecycle = { server, owner, onClose, onExit };
    server.once('close', onClose); owner.once('exit', onExit);
  }
  event(row) { this.events.push({ ...row, at: Date.now() }); if (this.events.length > 40) this.events.shift(); }
  init() {
    if (this.closed) throw new PKError('LOCAL_CLOSED');
    if (this.env.CINEJOY_OFF === '1') throw new PKError('LOCAL_DISABLED');
    if (this.engine) return;
    const directory = path.resolve(this.env.CINEJOY_STATE_DIR || path.join(this.root, 'cinejoy-data'));
    const pool = new Pool({ file: path.join(directory, 'cinejoy_pk_pool.json'), freshMs: Number(this.env.CINEJOY_FRESHMS || 1800000), maxNodes: Number(this.env.CINEJOY_MAXNODES || 4000), maxUnprovenAgeMs: Number(this.env.CINEJOY_UNPROVENMS || 21600000), staleGraceMs: Number(this.env.CINEJOY_STALEGRACE || 1200000) });
    try {
      if (!Object.keys(pool.nodes).length) {
        pool.add(JSON.parse(fs.readFileSync(path.join(__dirname, 'cinejoy-pk/data/candidates.json'), 'utf8')).slice(0, 1200), 'CineJoy address-only seed');
        pool.save();
      }
      // ★ v1.34.442 (Vidy-style candidate power): feed the trainer from our own proven
      // pools (bench POOL / session-proven / local reserve) — the mbPoolSync pattern.
      // Proofs stay source-specific: every node still earns the full same-proxy
      // API+HLS+media proof here; only candidate quality changes.
      try {
        const extra = typeof this.candidateSource === 'function' ? this.candidateSource() : [];
        if (Array.isArray(extra) && extra.length) {
          const seeded = pool.add(extra, 'vidy-pool-seed');
          if (seeded > 0) { pool.save(); this.log('[cinejoy] seeded ' + seeded + ' proven-pool candidates'); }
        }
      } catch (eSeed) { }
      this.engine = new Engine({ pool, sessionFactory: proxy => new Session(proxy, { timeout: Number(this.env.CINEJOY_SES_TMO || 5200) }) });
      this.refiller = new Refiller(this.engine, { target: Number(this.env.CINEJOY_TARGET || 24), parallel: 14, limit: Number(this.env.CINEJOY_LIMIT || 140), intervalMs: 60000, refreshBeforeMs: 240000, budgetMs: 45000 }); /* v484 */
    } catch (e) { pool.close(); throw e; }
  }
  start() {
    if (this.started || this.closed || this.env.CINEJOY_OFF === '1') return;
    try { this.init(); this.started = true; this.initialError = null; }
    catch (e) { this.initialError = publicError(e); this.log('[cinejoy] startup: ' + this.initialError.code); return; }
    if (this.env.CINEJOY_REFILL !== '0') {
      let warmBurst = 0;
      const refill = (fromInterval = false) => {
        if (fromInterval) warmBurst = 0;
        if (this.closed || (this.requests !== 0 && !this.refiller.enterForeground)) return;
        const p = (this.refiller.tick ? this.refiller.tick() : this.refiller.run());
        p.then(() => {
          if (this.closed || !this.refiller || this.refillKick) return;
          const minReserve = this.env.CINEJOY_DISCOVERY !== '0' ? Math.min(12, this.refiller.target || 4) : 1; /* v484 */
          const cold = SERVERS.some(s => !(this.refiller.serverCooled && this.refiller.serverCooled(s)) && !this.engine.pool.ready(s).length);
          const lowReserve = minReserve > 1 && warmBurst < 20 && SERVERS.some(s => !(this.refiller.serverCooled && this.refiller.serverCooled(s)) && this.engine.pool.ready(s, { includeBusy: true }).length < minReserve);
          if (cold || lowReserve) {
            if (!cold) warmBurst++;
            this.refillKick = setTimeout(() => { this.refillKick = null; refill(false); }, cold ? 1000 : 1800);
            this.refillKick.unref?.();
          }
        }).catch(e => this.event({ type: 'refill-error', code: e.code || e.name }));
      };
      refill(true);
      this.refillTimer = setInterval(() => refill(true), 60000); this.refillTimer.unref?.();
    }
    if (this.env.CINEJOY_DISCOVERY !== '0') {
      const discover = () => this.discover().then(d => {
        if (d && this.env.CINEJOY_REFILL !== '0' && !this.closed && this.refiller && SERVERS.some(s => this.refiller.need(s))) {
          (this.refiller.tick ? this.refiller.tick() : this.refiller.run()).catch(() => {});
        }
        return d;
      }).catch(e => this.event({ type: 'discovery-error', code: e.code || e.name }));
      this.discoveryKick = setTimeout(discover, 150); this.discoveryKick.unref?.();
      this.discoveryTimer = setInterval(discover, 600000); this.discoveryTimer.unref?.();
    }
  }
  discover() {
    if (this.discoveryWork) return this.discoveryWork;
    this.discoveryWork = this._discover().finally(() => { this.discoveryWork = null; this.discoveryController = null; });
    return this.discoveryWork;
  }
  async _discover() {
    if (this.closed) return null;
    this.init(); const pool = this.engine.pool, ctrl = new AbortController(); this.discoveryController = ctrl;
    const timer = setTimeout(() => ctrl.abort(new PKError('LOCAL_DEADLINE')), 20000); timer.unref?.();
    const session = new Session(null, { discovery: true, timeout: 6000 }), addresses = [];
    const feedUrls = [
      'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
      'https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt',
      'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt',
      'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&protocol=http&proxy_format=ipport&format=text&timeout=5000'
    ];
    try {
      const fetched = await Promise.all(feedUrls.map(async url => {
        try {
          const r = await session.get(url, { signal: ctrl.signal, maxBytes: 2 * 1024 * 1024, expectedStatus: [200] });
          const found = r.body.toString().match(/\b\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}\b/g) || [];
          return { ok: true, count: found.length, found };
        } catch (e) { return { ok: false, code: e.code || e.name, found: [] }; }
      }));
      const feeds = fetched.map(({ ok, count, code }) => ok ? { ok, count } : { ok, code });
      const lists = fetched.map(x => x.found).filter(x => x.length);
      const maxLen = lists.reduce((m, x) => Math.max(m, x.length), 0);
      for (let i = 0; i < maxLen && addresses.length < 3600; i++) {
        for (const list of lists) if (i < list.length) addresses.push(list[i]);
      }
      ctrl.signal.throwIfAborted();
      if (addresses.length) {
        // v1.34.481: prune old never-proven junk (and cap overflow) BEFORE inflow; add() also respects maxNodes.
        pool.prune({ room: Math.min(1200, Math.floor(addresses.length / 3)) });
        const added = pool.add(addresses, 'fresh public candidate feed'); pool.save();
        this.lastDiscovery = { at: Date.now(), added, feeds };
      }
      return this.lastDiscovery;
    } finally { clearTimeout(timer); await session.close(); }
  }
  async resolveOne(server, sample, signal, deadline) {
    let last, attempts = 0;
    const tried = new Set(), windowMs = Math.max(20, deadline - Date.now());
    const maxAttempts = windowMs >= 4000 ? 3 : 2;
    const firstBudget = Math.min(windowMs >= 4000 ? 4800 : 3800, Math.max(20, Math.floor(windowMs * 0.52)));
    const secondBudget = Math.min(4200, Math.max(20, Math.floor(windowMs * 0.42)));
    const warmDeadline = Math.min(deadline, Date.now() + 1800);
    while (!signal.aborted && Date.now() < deadline && attempts < maxAttempts) {
      if (!this.engine.pool.servingCandidates(server, { excludeIds: [...tried] }).length) { /* v479 stale-grace gate */
        // A fresh endpoint may be leased, or OUR already-running verification
        // can make one ready on this tap. Keep the same absolute deadline and
        // require a fresh server-specific proof before taking any serving lease.
        const busyFresh = this.engine.pool.ready(server, { includeBusy: true }).some(n => !tried.has(n.id) && this.engine.pool.busy.has(n.id));
        const cooled = !!this.refiller?.serverCooled?.(server);
        const warming = !cooled && Date.now() < warmDeadline && this.refiller?.warming?.(server, tried);
        if (!busyFresh && !warming) throw last || new PKError('NO_READY_PROXY');
        await wait(Math.min(100, Math.max(1, deadline - Date.now())), signal); continue;
      }
      attempts++;
      try {
        // Reserve part of our existing budget for distinct verified backups. A slow
        // primary must not consume the whole window and silently prevent failover.
        const remaining = Math.max(20, deadline - Date.now());
        const availCount = this.engine.pool.ready(server, { includeBusy: true }).filter(n => !tried.has(n.id)).length;
        const hasAnotherBackup = attempts === 2 && maxAttempts === 3 && availCount >= 2;
        const attemptBudget = attempts === 1 ? Math.min(firstBudget, remaining) : (hasAnotherBackup ? Math.min(secondBudget, remaining) : Math.min(30000, remaining));
        const maxLanes = (windowMs >= 3500 && availCount >= 3) ? 3 : ((windowMs >= 2500 && availCount >= 2) ? 2 : 1);
        const result = await this.engine.resolve(server, sample, { signal, budgetMs: attemptBudget, hedgeDelayMs: 260, maxLanes, excludeProxyIds: [...tried] });
        if (attempts > 1 || result.lane > 0) this.engine.pool.metrics.failovers++;
        return result;
      } catch (e) {
        last = e;
        for (const row of e.attempts || []) if (row.proxyId) tried.add(row.proxyId);
        // Readiness can change between this wrapper and Engine.track's microtask.
        // A sibling taking the last lease is not an extraction failure or a spent attempt.
        if (e.code === 'NO_READY_PROXY') { attempts--; await wait(Math.min(100, Math.max(1, deadline - Date.now())), signal); continue; }
        if (e.code === 'LOCAL_DEADLINE' && !signal.aborted) continue;
        if (!['transport', 'source-block', 'rate-limit', 'upstream'].includes(classify(e))) throw e;
      }
    }
    throw last || signal.reason || new PKError('LOCAL_DEADLINE');
  }
  streams(options) {
    const { type, id, season, episode, origin, config } = options;
    const c = cleanConfig(config);
    if (!c.servers.length || this.env.CINEJOY_OFF === '1') return Promise.resolve([]);
    let identity;
    try { identity = requestIdentity(type, id, season, episode); this.init(); }
    catch (e) { this.event({ type: 'request-error', code: e.code || e.name }); return Promise.resolve([]); }
    const key = identity.key + '|' + origin + '|' + c.excluded.join(',') + '|' + c.qualities.join(',');
    if (this.active.has(key)) return this.active.get(key);
    const work = this._streams(identity, origin, config, c).finally(() => this.active.delete(key));
    this.active.set(key, work); return work;
  }
  async _streams(identity, origin, config, c) {
    const configured = Number(this.env.CINEJOY_BUDGET_MS), budget = Number.isFinite(configured) && configured >= 100 && configured <= 11000 ? configured : 10800; /* v485 */
    const began = Date.now(), deadline = began + budget, ctrl = new AbortController(); this.controllers.add(ctrl); this.requests++;
    const timer = setTimeout(() => ctrl.abort(new PKError('LOCAL_DEADLINE')), budget); timer.unref?.();
    // The refiller can yield just a refresh holding a needed valid proof, while
    // leaving cold verification and unrelated work alive during repeated traffic.
    const demand = this.refiller?.enterForeground?.(c.servers);
    if (demand?.yielded) this.event({ type: 'refill-yield', tasks: demand.yielded });
    // Retain the original contract for explicitly injected legacy refiller stubs.
    if (!this.refiller?.enterForeground && c.servers.every(server => this.engine.pool.ready(server).length > 0) && this.refiller?.controller && !this.refiller.controller.signal.aborted) {
      this.refiller.controller.abort(new PKError('LOCAL_FOREGROUND', 'Yield CineJoy refill to foreground'));
      this.event({ type: 'refill-yield' });
    }
    let pending = false;
    const incomplete = error => !['content', 'cancelled'].includes(classify(error));
    // Non-enumerable source metadata preserves the plain stream-array/JSON
    // contract while the existing collector can still read cards.$pend.
    const mark = cards => { if (pending) Object.defineProperty(cards, '$pend', { value: true }); return cards; };
    try {
      const sample = await this.metadata.load(identity, ctrl.signal).catch(e => {
        // ★ v1.34.442: TMDB enrichment failure must not zero the whole tap — the PK
        // protocol keys on the TMDB id; title/year are optional payload hints.
        const fb = fallbackSample(identity);
        if (!fb) throw e;
        this.event({ type: 'metadata-fallback', code: e && (e.code || e.name) });
        return fb;
      });
      // Lease the scarcest server's endpoints first, then restore public card order.
      const order = c.servers.slice().sort((a, b) => this.engine.pool.ready(a).length - this.engine.pool.ready(b).length);
      const lists = await Promise.all(order.map(async server => {
        try {
          const result = await bounded(this.resolveOne(server, sample, ctrl.signal, deadline), ctrl.signal);
          const cards = cardsFor(result, sample, origin, config);
          this.event({ type: 'served', server, cards: cards.length, ms: Date.now() - began, proxyId: result.proxyId });
          return cards;
        } catch (e) { pending = incomplete(e) || pending; this.event({ type: 'source-error', server, code: e.code || e.name, ms: Date.now() - began }); return []; }
      }));
      return mark(c.servers.flatMap(server => lists[order.indexOf(server)]));
    } catch (e) { pending = incomplete(e) || pending; this.event({ type: 'metadata-error', code: e.code || e.name, ms: Date.now() - began }); return mark([]); }
    finally { demand?.release(); clearTimeout(timer); this.controllers.delete(ctrl); this.requests--; }
  }
  handle(req, res, pathname) {
    if (manifests.serve(req, res, pathname)) return true;
    if (pathname !== '/_cinejoy') return false;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) { res.writeHead(405); res.end(); return true; }
    const body = JSON.stringify(this.status());
    res.writeHead(req.method === 'OPTIONS' ? 204 : 200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' || req.method === 'OPTIONS' ? undefined : body); return true;
  }
  status() {
    const refill = this.refiller?.status();
    return { source: 'CineJoy', domain: 'cinejoy.pk', revision: REVISION, enabled: this.env.CINEJOY_OFF !== '1', servers: SERVERS.slice(), started: this.started, delivery: DELIVERY, videoProxy: false, requests: this.requests, pool: this.engine?.pool.summary() || null, refill: refill ? { ...refill, enabled: !!this.refillTimer, intervalMs: 60000 } : null, discovery: this.lastDiscovery, initialError: this.initialError, events: this.events.slice(-12) };
  }
  close() {
    if (this.closing) return this.closing;
    this.closed = true; clearInterval(this.refillTimer); clearTimeout(this.refillKick); clearInterval(this.discoveryTimer); clearTimeout(this.discoveryKick); this.refillTimer = null; this.refillKick = null;
    if (this.lifecycle) {
      const { server, owner, onClose, onExit } = this.lifecycle;
      server.removeListener('close', onClose); owner.removeListener('exit', onExit); this.lifecycle = null;
    }
    this.closing = (async () => {
      for (const ctrl of this.controllers) ctrl.abort(new PKError('ABORTED'));
      this.discoveryController?.abort(new PKError('ABORTED'));
      await this.discoveryWork?.catch(() => {});
      await this.refiller?.close(); await Promise.allSettled([...this.active.values()]);
      await this.engine?.close();
    })();
    return this.closing;
  }
}
module.exports = { create: options => new CineJoy(options), CineJoy, cleanConfig, cardsFor, subtitles, SERVERS, REVISION, fallbackSample };
