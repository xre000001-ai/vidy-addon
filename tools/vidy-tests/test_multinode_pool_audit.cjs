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

    const servers = ['miami', 'boise', 'atlanta', 'munich', 'chicago', 'vegas', 'oakland', 'portland', 'reno'];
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
      setTimeout: (fn, ms) => { activeTimers++; const id = setTimeout(() => { activeTimers = Math.max(0, activeTimers - 1); fn(); }, ms); return id; },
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
    for (const srv of ['miami', 'boise', 'atlanta', 'munich', 'chicago', 'vegas', 'oakland', 'portland', 'reno']) {
      assert(src.includes(`'${srv}'`), 'missing active Vidy server ' + srv);
    }
    assert(src.includes('const allNine = (typeof SERVERS_ON'), 'vhotWarm must cover all 9 active servers for PXPL discovery');
    assert(src.includes('vpxSeedCharge(px); vpxCharge(px, 2);'), 'vidySessionFor must charge seed quota');
    assert(!src.includes('_prune(SNBAN, L0)'), 'memPurgeAll must not pass numeric SNBAN timestamps to object _prune');
    assert(src.includes('for (const [sn, u] of SNBAN)'), 'memPurgeAll must prune SNBAN by numeric expiry');
    assert(src.includes('for (const [px, t] of VPX_SEED)'), 'memPurgeAll must prune expired VPX_SEED entries');
    assert(src.includes('if (proven.length >= 24) return proven;'), 'groupCandidates must ensure >=24 diverse candidates before skipping backup benches');
  }

  console.log('multinode 9-server proxy pool audit tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
