'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const proxyGroups = require('./proxy_groups.cjs');

const serverPath = path.join(__dirname, '..', '..', 'server.js');
const src = fs.readFileSync(serverPath, 'utf8');

function sliceBetween(startNeedle, endNeedle) {
  const i = src.indexOf(startNeedle);
  assert(i >= 0, 'missing start anchor: ' + startNeedle);
  const j = src.indexOf(endNeedle, i);
  assert(j > i, 'missing end anchor: ' + endNeedle);
  return src.slice(i, j);
}

(async () => {
  // 1. Per-IP quota accounting + /24 subnet spreading across 9-server groups
  {
    const code = sliceBetween('const VUSEC = Number(', 'function vidyScore(px)');
    const ctx = {
      process: { env: {} },
      Date, Math, Map, Set, Number, String, console,
      VUSED: 7,
      VPX_USED: new Map(),
      VIDY_OK: new Map(),
      VIDY_DROP: new Set(),
      TST: { pruned: 0 },
      DBG: false,
    };
    vm.runInNewContext(code, ctx);

    // Multi-port sibling proxies on one IP share upstream seed/call quota
    for (let i = 0; i < 7; i++) ctx.vpxSeedCharge('102.244.78.61:8080');
    assert.strictEqual(ctx.vpxSeedLeft('102.244.78.61:8080'), 0);
    assert.strictEqual(ctx.vpxSeedLeft('102.244.78.61:8081'), 0, 'sibling port on same IP must share seed quota');
    assert.strictEqual(ctx.vpxLeft('102.244.78.61:8085'), 0, 'sibling port on same IP must see exhausted vpxLeft');

    // Subnet spreading prevents 10 sibling ports on 102.244.78.x from monopolizing all 3 9-server groups
    const rawNodes = [
      ...Array.from({ length: 10 }, (_, i) => `102.244.78.61:${8080 + i}`),
      '185.10.20.1:8080',
      '45.67.89.2:3128',
      '91.22.33.4:8080',
      '203.0.113.9:1080',
    ];
    const spread = ctx.spreadSubnets(rawNodes);
    const firstWaveSubnets = new Set(spread.slice(0, 5).map(px => ctx.sub24(px)));
    assert.strictEqual(firstWaveSubnets.size, 5, 'first wave must use 5 distinct /24 subnets');
    const sameIpCount = spread.filter(px => px.startsWith('102.244.78.61:')).length;
    assert(sameIpCount <= 2, 'per-IP cap must trim 10 sibling ports down to <=2');

    const servers = ['miami', 'boise', 'nashville', 'munich', 'chicago', 'vegas', 'oakland', 'portland', 'reno'];
    const grp = proxyGroups.create(servers, spread, 3);
    const picked = ['miami', 'munich', 'oakland'].map(srv => {
      const px = grp.pick(srv);
      assert(grp.take(px, srv));
      return px;
    });
    assert.strictEqual(new Set(picked.map(px => ctx.sub24(px))).size, 3, 'all 3 server groups must get distinct /24 subnets');

    // vidyNodeFault & vidyNodeBad must NOT penalize or drop nodes on rate_limited / abandoned / quota
    ctx.VIDY_OK.set('9.9.9.9:8080', { ms: 900, ts: Date.now() - 3 * 3600 * 1000, fails: 5, ok: 2, att: 7, runAtt: 5 });
    assert.strictEqual(ctx.vidyNodeFault('rate_limited'), false);
    assert.strictEqual(ctx.vidyNodeFault('abandoned'), false);
    assert.strictEqual(ctx.vidyNodeFault('http_429'), false);
    ctx.vidyNodeBad('9.9.9.9:8080', 'rate_limited');
    ctx.vidyNodeBad('9.9.9.9:8080', 'abandoned');
    assert(ctx.VIDY_OK.has('9.9.9.9:8080'), 'rate_limited/abandoned must never drop a verified node');
    assert.strictEqual(ctx.VIDY_OK.get('9.9.9.9:8080').fails, 5);

    // Genuine fault #6 on an old node DOES drop it
    assert.strictEqual(ctx.vidyNodeFault('tun-timeout'), true);
    ctx.vidyNodeBad('9.9.9.9:8080', 'tun-timeout');
    assert(!ctx.VIDY_OK.has('9.9.9.9:8080') && ctx.VIDY_DROP.has('9.9.9.9:8080'));
  }

  // 2. Cold-boot vidyPrune protection + 5500ms sessionProof threshold
  {
    const code = sliceBetween('function vidyVKey()', 'setInterval(() => { try { vidyPrune()');
    const ctx = {
      process: { env: {} },
      require, __dirname: path.join(__dirname, '..', '..'),
      Date, Math, Map, Set, Number, String, Object, JSON, Infinity,
      setInterval: () => ({ unref() {} }),
      VIDY_FILE_TS: new Map(),
      VIDY_OK: new Map(),
      PTUN_COOL: new Map(),
      SNBAN: new Map(),
      SEED_PX: new Map(),
      PX_NORE: new Map(),
      TST: { pruned: 0 },
      DBG: false,
    };
    vm.runInNewContext(code, ctx);

    // Session-proven node at 4300ms survives vidyMaxMsFor, unproved ping node at 4300ms does not
    assert.strictEqual(ctx.vidyMaxMsFor({ ms: 4300, sessionProof: Date.now(), ok: 2 }), 5500);
    assert.strictEqual(ctx.vidyMaxMsFor({ ms: 4300, sessionProof: 0, ok: 0 }), 3500);

    // Simulate cold restart with 8-hour-old persisted node (historical att=6, runAtt=0)
    const oldTs = Date.now() - 8 * 3600 * 1000;
    ctx.VIDY_OK.set('1.2.3.4:8080', { ms: 1400, ts: oldTs, fails: 0, ok: 6, att: 6, runAtt: 0, sessionProof: oldTs });
    assert.strictEqual(ctx.vidyPrune(), 0, 'boot-loaded node with runAtt=0 must NOT be wiped at t=60s before re-testing');
    assert(ctx.VIDY_OK.has('1.2.3.4:8080'));

    // Once tested >=3 times in THIS process without success, vidyPrune drops it
    ctx.VIDY_OK.get('1.2.3.4:8080').runAtt = 3;
    assert.strictEqual(ctx.vidyPrune(), 1);
    assert(!ctx.VIDY_OK.has('1.2.3.4:8080'));
  }

  // 3. Hedged group race: cancels pending hedge lanes on fast win, refreshes laneDl, fires onRaceFailure at most once
  {
    const code = sliceBetween('async function vidyFetch(o) {', 'function racePool(');
    let sessions = [];
    let activeTimers = 0;
    const ctx = {
      process: { env: { VYHEDGE: '70', VYHEDGE3: '140', PXVTO: '3200' } },
      require: p => {
        if (p.endsWith('wait_proxy.cjs')) return require('../vidy-runtime/wait_proxy.cjs');
        throw new Error('unexpected require ' + p);
      },
      Date, Math, Set, Map, Number, String, Object, Promise, Error,
      setTimeout: (fn, ms) => { activeTimers++; const id = setTimeout(() => { activeTimers = Math.max(0, activeTimers - 1); fn(); }, ms); id.unref = () => id; return id; }, // v1.34.440: server sleepCancel unrefs hedge sleeps — in this isolated VM that would drain the loop and exit 0 before later blocks run; keep them ref'd here only
      clearTimeout: id => { clearTimeout(id); },
      vsrvKey: o => o.srv,
      vsrvOpen: () => false,
      snBanned: () => false,
      ptunAllowed: () => true,
      vpxLeft: () => 8,
      VY_EXPLORE_FAIL: new Map(),
      VPX_BUSY: new Map(),
      vpxTake: () => true,
      vpxFree: () => {},
      vySlot: async () => {},
      vyFree: () => {},
      VGIANT: ['miami', 'boise', 'atlanta', 'munich', 'chicago'],
      vidySessionP: async (px, opts, tmo) => {
        sessions.push({ px, tmo });
        return ctx._sessionImpl(px, opts, tmo);
      },
    };
    vm.runInNewContext(code, ctx);

    // 3A: Fast lane(0) win cancels lane(70) and lane(140) completely
    sessions = [];
    ctx._sessionImpl = async (px) => {
      await new Promise(r => setTimeout(r, 15));
      return { ct: 'ok', seed: 's', px };
    };
    const grpA = proxyGroups.create(['miami'], ['10.0.0.1:80', '10.1.0.2:80', '10.2.0.3:80'], 3);
    const attemptedA = new Set();
    let breakerA = 0;
    const resA = await ctx.vidyFetch({
      srv: 'miami', tmdbId: 278, q: {}, group: grpA, attempted: attemptedA,
      onRaceFailure: () => { breakerA++; }, foregroundDeadline: Date.now() + 5000,
    });
    assert.strictEqual(resA.px, '10.0.0.1:80');
    await new Promise(r => setTimeout(r, 180));
    assert.strictEqual(sessions.length, 1, 'winning lane(0) must cancel delayed hedge lanes before they start sessions');
    assert.strictEqual(attemptedA.size, 1, 'cancelled hedge lanes must not pollute attempted set');
    assert.strictEqual(breakerA, 0);

    // 3B: Lane(0) fails with source error, lane(70) wins => onRaceFailure MUST NOT fire
    sessions = [];
    ctx._sessionImpl = async (px, opts) => {
      if (px === '10.0.0.1:80') {
        opts.onSourceFailure();
        throw new Error('tun-read-timeout');
      }
      return { ct: 'ok2', seed: 's2', px };
    };
    const grpB = proxyGroups.create(['miami'], ['10.0.0.1:80', '10.1.0.2:80', '10.2.0.3:80'], 3);
    let breakerB = 0;
    const resB = await ctx.vidyFetch({
      srv: 'miami', tmdbId: 278, q: {}, group: grpB, attempted: new Set(),
      onRaceFailure: () => { breakerB++; }, foregroundDeadline: Date.now() + 5000,
    });
    assert.strictEqual(resB.px, '10.1.0.2:80');
    assert.strictEqual(breakerB, 0, 'hedge rescue must NOT record a server race failure');

    // 3C: All 3 lanes fail with source error => onRaceFailure fires ONCE (not 3 times)
    sessions = [];
    ctx._sessionImpl = async (_px, opts) => {
      opts.onSourceFailure();
      throw new Error('http_502');
    };
    const grpC = proxyGroups.create(['miami'], ['10.0.0.1:80', '10.1.0.2:80', '10.2.0.3:80'], 3);
    let breakerC = 0;
    await assert.rejects(
      () => ctx.vidyFetch({
        srv: 'miami', tmdbId: 278, q: {}, group: grpC, attempted: new Set(),
        onRaceFailure: () => { breakerC++; }, foregroundDeadline: Date.now() + 5000,
      }),
      /http_502/
    );
    assert.strictEqual(breakerC, 1, 'full hedge failure must fire onRaceFailure exactly once');
  }

  // 4. Shared-proxy parallel tunnel guard in apiGetTRaw: never cool-ban a proxy that has a live tunnel
  {
    const code = sliceBetween('async function apiGetTRaw(px, url, tmo, hdrs, tag) {', 'async function seedViaPxRaw(');
    let coolCalls = 0;
    let liveEnt = { busy: true, s: { destroyed: false } };
    let openCount = 0;
    const ctx = {
      process: { env: {} },
      Date, Math, Number, String, Object, Error, console,
      API: 'https://api.example',
      DBG: false,
      TST: { dead: 0, reuse: 0, retry: 0, failr: 0, req: 0 },
      PX_NORE: new Map(),
      PTUN: new Map(),
      PTUN_COOL: new Map(),
      VIDY_OK: new Map(),
      VIDY_DROP: new Set(),
      VIDY_TRIED: new Map(),
      ptunLive: () => liveEnt,
      ptunOpen: async () => {
        openCount++;
        if (openCount === 1) {
          // Sibling request finishes right as 2nd socket is refused by maxconn=1 proxy
          liveEnt.busy = false;
          throw new Error('tun-refused');
        }
        throw new Error('should-have-reused-live-tunnel');
      },
      ptunConnectFailCool: () => { coolCalls++; },
      ptunReq: async () => ({ code: 200, body: '{"ok":1}', keepAlive: true }),
      ptunDrop: () => {},
      tfail: () => {},
      pbad: () => {},
      vpxBurn: () => {},
      snBan: () => {},
      ppath: () => ({}), // v1.34.440: apiGetTRaw success path calls ppath (defined outside the slice)
      __dirname: path.join(__dirname, '..', '..'), // v1.34.440: top-level SPOOL_FILE const needs require('path')+__dirname
      require: p => { if (p === 'path') return require('path'); throw new Error('unexpected require ' + p); },
      setTimeout: () => ({ unref() { } }), // v1.34.440: slice top-level spool bootstrap must not fire in the VM
      setInterval: () => ({ unref() { } }), // v1.34.440: pxsWarmTimer + SRC_PROBE interval are eval'd but never fired here
    };
    vm.runInNewContext(code, ctx);

    // Reuse freed live tunnel on retry without cool-banning
    const body = await ctx.apiGetTRaw('5.6.7.8:8080', 'https://api.example/boise/sources', 3000, null, 'vidy:boise');
    assert.strictEqual(body, '{"ok":1}');
    assert.strictEqual(coolCalls, 0, 'must not cool-ban proxy when primary tunnel is alive');

    // Even if primary tunnel stays busy and open throws, coolCalls stays 0 while primary tunnel is alive
    liveEnt = { busy: true, s: { destroyed: false } };
    ctx.ptunOpen = async () => { throw new Error('tun-timeout'); };
    await assert.rejects(() => ctx.apiGetTRaw('5.6.7.8:8080', 'https://api.example/atlanta/sources', 3000, null, 'vidy:atlanta'), /tun-timeout/);
    assert.strictEqual(coolCalls, 0, 'must not cool-ban proxy while sibling server holds live tunnel');
  }

  // 5. Architectural invariants across all 9 servers + SNBAN/VPX_SEED memory purge
  {
    for (const srv of ['miami', 'boise', 'munich', 'nashville', 'chicago', 'reno', 'oakland', 'vegas', 'portland']) {
      assert(src.includes(`'${srv}'`), 'missing active Vidy server ' + srv);
    }
    assert(src.includes('const allNine = (typeof SERVERS_ON'), 'vhotWarm must cover all 9 active servers for PXPL discovery');
    assert(src.includes('vpxSeedCharge(px); vpxCharge(px, 2);'), 'vidySessionFor must charge seed quota');
    assert(!src.includes('_prune(SNBAN, L0)'), 'memPurgeAll must not pass numeric SNBAN timestamps to object _prune');
    assert(src.includes('for (const [sn, u] of SNBAN)'), 'memPurgeAll must prune SNBAN by numeric expiry');
    assert(src.includes('for (const [px, t] of VPX_SEED)'), 'memPurgeAll must prune expired VPX_SEED entries');
    assert(src.includes('if (proven.length >= 24) return proven;'), 'groupCandidates must ensure >=24 diverse candidates before skipping backup benches');
  }

  // 6. TLS 1.2/1.3 session ticket cache + ptunPark + VY_REFILL zero-socket-leak & single-tunnel validation
  {
    const tlsCode = sliceBetween('const TLS_SESS = new Map();', 'const fs = require(');
    const tlsCtx = { Map, Date, Buffer };
    vm.runInNewContext(tlsCode, tlsCtx);
    const ticket = Buffer.from('tls13-session-ticket');
    tlsCtx.tlsSessPut('api.wecollege.net', ticket);
    assert.strictEqual(tlsCtx.tlsSessGet('api.wecollege.net'), ticket);
    tlsCtx.tlsSessDrop('api.wecollege.net');
    assert.strictEqual(tlsCtx.tlsSessGet('api.wecollege.net'), undefined);

    const parkCode = sliceBetween('function ptunDrop(px, ent)', 'function ptunOpen(px, tmo)');
    const refillCode = sliceBetween('const VY_WHY = {};', 'setTimeout(() => {\n  VY_REFILL.tick()');
    let opens = 0, destroyed = 0, takeAllowed = true, failSession = false;
    const ptunMap = new Map();
    const rCtx = {
      process: { env: {} },
      require: p => {
        if (p.endsWith('active_refill.cjs')) return require('../vidy-runtime/active_refill.cjs');
        if (p.endsWith('fair_candidates.cjs')) return require('../vidy-runtime/fair_candidates.cjs');
        throw new Error('unexpected require ' + p);
      },
      Date, Math, Map, Set, Number, String, Object, Array, Promise, URLSearchParams, JSON, Error,
      PTUN: ptunMap,
      PTUN_LIVE_FAST: px => ptunMap.has(px),
      INFLIGHT_STREAM: 0, LAST_STREAM_AT: 0, MMR_ACTIVE_UNTIL: 0, SK: { liveN: 0 },
      VIDY_OK: new Map([['7.7.7.7:8080', { ms: 1200, ts: 1, fails: 0 }]]), // stale verified node
      VIDY_STALE: () => true,
      VIDY_DROP: new Set(), VIDY_TRIED: new Map(), VPX_BUSY: new Map(),
      SPOOL: new Map(), POOL: [{ px: '7.7.7.7:8080', ms: 1200 }, { px: '8.8.8.8:8080', ms: 1100 }], PX_SITE: new Set(),
      VY_DISCOVERY: { candidates: () => [] },
      pxRawRecent: () => [],
      spoolFresh: () => false,
      snBanned: () => false,
      ptunAllowed: () => true,
      vpxLeft: () => 6,
      vpxSrcLeft: () => 5,
      vidyReadyCount: () => 0,
      loopOkMid: () => true,
      vySlot: async () => {},
      vyFree: () => {},
      ptunOpen: async () => {
        opens++;
        return {
          s: { destroyed: false, writable: true, destroy() { this.destroyed = true; destroyed++; } },
          ts: Date.now(), busy: false, ms: 900, hm: {},
        };
      },
      ptunConnectFailCool: () => {},
      vpxTake: () => takeAllowed,
      vpxFree: () => {},
      vpxCharge: () => {},
      vpxSeedCharge: () => {},
      API: 'https://api.example',
      proxiedGet: async (px, u) => {
        assert(ptunMap.has(px), 'precheck tunnel must be parked in PTUN so /seed reuses it instead of leaking & opening a 2nd/3rd socket');
        const ent = ptunMap.get(px);
        if (failSession) throw new Error('http_502');
        ent.used = (ent.used || 0) + 1;
        if (u.includes('/seed')) return JSON.stringify({ seed: 's278' });
        return 'ct278';
      },
      vidyDecrypt: () => JSON.stringify({ sources: [{ url: 'https://cdn.example/index-v1.m3u8', quality: '1080p' }] }),
      vidyNodeOk: (px, ms) => { rCtx.VIDY_OK.set(px, { ms, ts: Date.now(), fails: 0 }); },
    };
    vm.runInNewContext(parkCode + '\n' + refillCode + '\nglobalThis.refill=VY_REFILL;', rCtx);

    // 6A: Stale verified node opens ONLY ONE precheck tunnel (not 2!), parks it, and passes session
    await rCtx.refill.tick();
    assert.strictEqual(opens, 2, 'two candidates -> exactly 1 precheck tunnel each (never double precheck)');
    assert.strictEqual(rCtx.refill.stats().passed, 2);

    // 6B: Deferred vpxTake destroys un-used parked socket cleanly (zero socket leak!)
    ptunMap.clear(); opens = 0; destroyed = 0; takeAllowed = false;
    rCtx.POOL = [{ px: '9.9.9.1:8080', ms: 1000 }];
    rCtx.VIDY_OK.clear();
    await rCtx.refill.tick();
    assert.strictEqual(opens, 1);
    assert.strictEqual(destroyed, 1, 'deferred candidate must destroy un-reused parked socket');
    assert.strictEqual(ptunMap.size, 0);

    // 6C: Failed session destroys un-used parked socket AND surfaces reason in stats().lastWhy
    takeAllowed = true; failSession = true; opens = 0; destroyed = 0;
    rCtx.POOL = [{ px: '9.9.9.2:8080', ms: 1000 }];
    await rCtx.refill.tick();
    assert.strictEqual(destroyed, 1, 'failed session must clean up unused parked tunnel');
    assert.strictEqual(rCtx.refill.stats().lastWhy.srv502, 1, 'VY_REFILL.stats().lastWhy must surface VY_WHY counts');
  }

  // 7. Egress-IP /seed coalescing across sibling ports + 25s reuse
  {
    const seedCode = sliceBetween('const SEED_PX = new Map();', 'async function vidyMetaQ(');
    let seedCalls = 0;
    const sCtx = {
      Map, Date, JSON, Error, Number, String, Promise, setTimeout,
      process: { env: {} },
      API: 'https://api.example',
      vpxKey: px => String(px).split(':')[0],
      vpxCharge: () => {},
      vpxSeedCharge: () => {},
      proxiedGet: async () => { seedCalls++; await new Promise(r => setTimeout(r, 10)); return '{"seed":"ip-shared-seed"}'; },
      tfail: () => {},
      PTUN_COOL: new Map(),
      VIDY_DROP: new Set(),
      VIDY_OK: new Map(),
    };
    vm.runInNewContext(seedCode + '\nglobalThis.seedViaPx=seedViaPx;', sCtx);
    const [s1, s2] = await Promise.all([
      sCtx.seedViaPx('102.244.78.61:8080', '278', 2000),
      sCtx.seedViaPx('102.244.78.61:3128', '278', 2000),
    ]);
    assert.strictEqual(s1, 'ip-shared-seed');
    assert.strictEqual(s2, 'ip-shared-seed');
    assert.strictEqual(seedCalls, 1, 'sibling ports on the same egress IP must coalesce /seed and share 25s cache');
    const s3 = await sCtx.seedViaPx('102.244.78.61:9999', '278', 2000);
    assert.strictEqual(s3, 'ip-shared-seed');
    assert.strictEqual(seedCalls, 1);
  }

  // 8. Smart age-aware vhRemint in vhServe + vhsFetchViaNodes server-specific fallback + playable() HTTP agent
  {
    const vhCode = sliceBetween('async function vhServe(req, res, b64) {', 'function vhFixCards(');
    let remintCalls = 0, playlistCalls = 0;
    let gpResult = '#EXTM3U\n#EXTINF:4,\nseg1.ts\n';
    const target = 'https://cdn.goldenkite.top/stream/index-v1.m3u8';
    const b64 = Buffer.from(target).toString('base64url');
    const vhMint = new Map([[target, { px: '1.2.3.4:8080', ts: Date.now() - 5000, ctx: { srv: 'miami', tmdbId: '278' }, q: '1080p' }]]);
    const vCtx = {
      Buffer, Date, Math, Map, Promise, String, Number, process: { env: { VHRMDELAY: '120' } },
      setTimeout: (fn, ms, ...a) => { const id = setTimeout(fn, ms, ...a); if (id && id.unref) id.unref(); return id; }, // v1.34.440: vhServe's internal 4-9s playlist-race timers must not pin the test process after assertions finish
      clearTimeout,
      originOf: () => 'https://addon.example',
      VH_C: new Map(), VH_TTL: 120000, VH_MINT: vhMint, VH_PRE: new Map(), VH_FAIL: new Map(),
      VHG: { sib: 0, remintOk: 0, remintNo: 0, serveOk: 0, serveFail: 0 },
      vhCachePut: () => {},
      vhSibTry: async () => null,
      vhGetPlaylist: async () => { playlistCalls++; await new Promise(r => setTimeout(r, 15)); return gpResult; },
      vhRemint: async () => { remintCalls++; return { body: '#EXTM3U\n#EXTINF:4,\nhealed.ts\n', target }; },
      vhRewrite: async b => b,
      vhIsDash: b => /<MPD[\s>]/i.test(String(b || '').slice(0, 800)),
      vuStampPlaylist: b => b,
      _shrink: () => {},
      vhPrewarm: () => {},
      diag: () => {},
    };
    vm.runInNewContext(vhCode + '\nglobalThis.vhServe=vhServe;', vCtx);

    // 8A: Fresh card (<3 min) whose mint node serves #EXTM3U in 15ms burns ZERO vhRemint calls!
    const mkRes = () => ({ status: 0, body: '', writeHead(s) { this.status = s; }, end(b) { this.body = b || ''; } });
    const res1 = mkRes();
    await vCtx.vhServe({}, res1, b64);
    await new Promise(r => setTimeout(r, 160));
    assert.strictEqual(res1.status, 200);
    assert.strictEqual(remintCalls, 0, 'fresh card succeeding fast must cancel delayed remint timer and burn 0 remint sessions');

    // 8B: Fresh card whose mint node rotated/403s STILL heals via vhRemint on the very first click
    vCtx.VH_C.clear();
    gpResult = '';
    const res2 = mkRes();
    await vCtx.vhServe({}, res2, b64);
    assert.strictEqual(res2.status, 200);
    assert(res2.body.includes('healed.ts'));
    assert.strictEqual(remintCalls, 1, 'failed playlist fetch must still trigger vhRemint within first click');

    // 8C: vhsFetchViaNodes prioritizes server-specific pxplGood(srv) + pxsRank('vidy:'+srv) and skips banned/cooled nodes
    const vhsCode = sliceBetween('async function vhsFetchViaNodes(target, host, directErr) {', 'async function vhsServe(');
    const triedNodes = [];
    const vhsCtx = {
      Date, Set, String, Promise,
      VHS_AFF: new Map(),
      VH_MINT: new Map([['https://atl.vividstone.top/tok123/index.m3u8', { px: '1.1.1.1:80', ts: Date.now(), ctx: { srv: 'atlanta' } }]]),
      pxplGood: srv => srv === 'atlanta' ? ['2.2.2.2:80', '3.3.3.3:80'] : [],
      pxsRank: key => key === 'vidy:atlanta' ? ['4.4.4.4:80'] : [],
      pxplGoodAny: () => ['9.9.9.9:80', '@direct'],
      snBanned: px => px === '3.3.3.3:80',
      ptunAllowed: px => px !== '9.9.9.9:80',
      VIDY_REFERER: 'https://www.vidy.st/', UA: 'ua',
      vhLooksHtml: () => false,
      vhSegBufOk: b => !!(b && b.length >= 1024),
      diag: () => {},
      proxiedGet: async px => {
        triedNodes.push(px);
        if (px === '2.2.2.2:80') return Buffer.alloc(2048, 0x47);
        throw new Error('403');
      },
    };
    vm.runInNewContext(vhsCode + '\nglobalThis.vhsFetchViaNodes=vhsFetchViaNodes;', vhsCtx);
    const segBuf = await vhsCtx.vhsFetchViaNodes('https://atl.vividstone.top/tok123/seg0.ts', 'atl.vividstone.top', '403');
    assert(segBuf && segBuf.length === 2048);
    assert(triedNodes.includes('1.1.1.1:80') && triedNodes.includes('2.2.2.2:80'));
    assert(!triedNodes.includes('3.3.3.3:80') && !triedNodes.includes('9.9.9.9:80') && !triedNodes.includes('@direct'));

    // 8D: playable() selects HAGENTP for http:// and SAGENTP for https://; dead jonjal symbols stay purged
    assert(src.includes("agent: u.indexOf('http:') === 0 ? HAGENTP : SAGENTP"), 'playable() must select HAGENTP for http:// string URLs');
    for (const deadSym of ['V1NOTE_47', 'V1NOTE_UNUSED', 'VH_SEGPROBE', 'MM_DCHK', 'VH_WARMFAIL', 'function vidyRing(']) {
      assert(!src.includes(deadSym), 'dead jonjal symbol must remain removed: ' + deadSym);
    }
  }

  console.log('multinode 9-server proxy pool audit tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
