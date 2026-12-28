'use strict';
// v1.34.440 — resource-pressure audit: byte caps, side-table prunes, vidyVSave throttle,
// VLEAD inflight hygiene, plus BingeBang (bb) default-source regression guards.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { namedFunction } = require('./extract.cjs');

const root = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('440 version sync', () => {
  assert.match(pkgJson.version, /^1\.34\.(?:4[4-9]\d|[5-9]\d\d)$/);
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
});

test('440 byte-cap source anchors (mm streaming readers, proxiedGet, ptunReq, plUnzip)', () => {
  // three mm streaming readers (mmReelCheck/mmVarProbe/mmTrkProbe) cancel at 460000 bytes;
  // post-loop mmPut stays guarded <450000 so cacheable playlists still complete normally
  assert.equal((serverSrc.match(/> 460000/g) || []).length, 3);
  assert.equal((serverSrc.match(/try \{ await rdr\.cancel\(\); \} catch \{ \} break;/g) || []).length, 3);
  assert.equal((serverSrc.match(/450000/g) || []).length >= 3, true);
  // proxiedGet: CONNECT-head + TLS-head at 64KB, body at 8MB — all three bail proxy-too-large
  assert.equal((serverSrc.match(/proxy-too-large/g) || []).length, 3);
  assert.equal((serverSrc.match(/> 65536/g) || []).length, 2);
  assert.ok(serverSrc.includes('bsize > 8388608'));
  // ptunReq: header / declared-CL / running-body all bail tun-too-large at 4MB
  assert.equal((serverSrc.match(/tun-too-large/g) || []).length, 3);
  assert.equal((serverSrc.match(/> 4194304/g) || []).length, 3);
  // plUnzip zip-bomb cap (oversize → ERR_BUFFER_TOO_LARGE → catch → '')
  assert.ok(serverSrc.includes('maxOutputLength: 16777216'));
});

test('440 prune + save-throttle source anchors', () => {
  // SPOOL_TRIED 10min TTL lives inside the SRC_PROBE interval (read@usable uses the same 10min)
  const i1 = serverSrc.indexOf('for (const k of Object.keys(SRC_PROBE || {})) {');
  const i2 = serverSrc.indexOf('}, 60000).unref?.();', i1);
  assert.ok(i1 > 0 && i2 > i1, 'SRC_PROBE interval located');
  assert.ok(serverSrc.slice(i1, i2).includes('SPOOL_TRIED.delete(sk)'), 'SPOOL_TRIED prune inside SRC_PROBE interval');
  assert.ok(serverSrc.includes("SPOOL_TRIED.get(k + '|' + px) || 0) > 10 * 60 * 1000"), 'cooldown read still 10min (expired≡ absent)');

  // sideTablesPrune registered AFTER the vidyPrune interval (outside the test slice) and unref'd
  const iPrune = serverSrc.indexOf('setInterval(() => { try { vidyPrune(); }');
  const iSide = serverSrc.indexOf('function sideTablesPrune()');
  const iSideReg = serverSrc.indexOf('const c = sideTablesPrune(); if (c)');
  assert.ok(iPrune > 0 && iSide > iPrune, 'sideTablesPrune def after vidyPrune interval');
  assert.ok(iSideReg > iSide, 'sideTablesPrune interval after its def');
  assert.ok(serverSrc.includes('setInterval(() => { try { const c = sideTablesPrune(); if (c) TST.stp = (TST.stp || 0) + c; } catch (e) { } }, 60000).unref?.();'));
  // never the generic _prune: it reads v.ts||v.t||0 and would wipe raw-ts maps entirely
  assert.ok(!serverSrc.slice(iSide, iSideReg).includes('_prune('), 'sideTablesPrune must not call generic _prune');

  // VLEAD: !cands path nulls inflight on a microtask — before, that record stayed inflight-truthy forever
  // (unprunable + key could never retry); now it becomes dead/non-inflight and prunes like the !win path
  assert.ok(serverSrc.includes("if (!cands.length) { rec.dead = true; Promise.resolve().then(() => { if (rec.inflight) rec.inflight = null; }); return null; }"));

  // vidyVSave: lag-path save removed, ~15s min-interval throttle in place
  assert.ok(!serverSrc.includes('if (!loopOk()) { vidyVSave(); return; }'), 'lag-path save gone');
  assert.ok(serverSrc.includes('let VSV_LAST = 0;'));
  assert.ok(serverSrc.includes('if (Date.now() - VSV_LAST < 15000) return;'));
});

test('440 ptunReq: CL/chunked/204 semantics intact, oversize streams bail (plain TCP)', async () => {
  const ctx = {
    Promise, URL, Buffer, Object, Number, Math, Error, String, Date, parseInt,
    setTimeout, clearTimeout,
    APIH: 'api.wecollege.net', UA: 'vidy-test', VIDY_REFERER: 'https://www.vidy.st/',
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'dechunk'), ctx);
  vm.runInContext(namedFunction(serverSrc, 'ptunReq'), ctx);

  const listen = handler => new Promise(res => { const s = net.createServer(handler); s.listen(0, '127.0.0.1', () => res(s)); });
  const close = srv => new Promise(r => srv.close(r));
  const call = async (srv, tmo) => {
    const ent = { s: net.connect({ host: '127.0.0.1', port: srv.address().port }) };
    await new Promise((r, j) => { ent.s.once('connect', r); ent.s.once('error', j); });
    try { return await ctx.ptunReq(ent, `http://127.0.0.1:${srv.address().port}/x`, tmo || 3000); }
    finally { try { ent.s.destroy(); } catch (e) { } }
  };
  // wait for the request head, then replay scripted response writes with small gaps (forces multi-event bodies)
  const scripted = writes => listen(sock => {
    let req = Buffer.alloc(0);
    const onReq = d => {
      req = Buffer.concat([req, d]);
      if (req.indexOf('\r\n\r\n') < 0) return;
      sock.removeListener('data', onReq);
      let i = 0;
      const step = () => {
        if (i >= writes.length) return;
        try { sock.write(writes[i++]); } catch (e) { return; }
        setTimeout(step, 8);
      };
      setTimeout(step, 5);
    };
    sock.on('data', onReq);
    sock.on('error', () => { });
  });

  // 1. content-length split across packets → parts reassembled once
  let srv = await scripted([
    'HTTP/1.1 200 OK\r\ncontent-length: 11\r\nconnection: keep-alive\r\n\r\nhello',
    ' world',
  ]);
  try {
    const r = await call(srv);
    assert.equal(r.code, 200);
    assert.equal(r.body, 'hello world');
    assert.equal(r.keepAlive, true);
  } finally { await close(srv); }

  // 2. chunked split across packets → rolling tail still sees the terminal frame
  srv = await scripted([
    'HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n',
    '6\r\n world\r\n',
    '0\r\n\r\n',
  ]);
  try {
    const r = await call(srv);
    assert.equal(r.code, 200);
    assert.equal(r.body, 'hello world');
  } finally { await close(srv); }

  // 3. 204 resolves with empty body
  srv = await scripted(['HTTP/1.1 204 No Content\r\n\r\n']);
  try {
    const r = await call(srv);
    assert.equal(r.code, 204);
    assert.equal(r.body, '');
  } finally { await close(srv); }

  // 4. declared content-length > 4MB bails before any body byte arrives
  srv = await scripted(['HTTP/1.1 200 OK\r\ncontent-length: 5000000\r\n\r\n']);
  try {
    await assert.rejects(() => call(srv), /tun-too-large/);
  } finally { await close(srv); }

  // 5. endless chunked stream past 4MB hits the running cap
  const big = 'x'.repeat(65536);
  const frame = c => Buffer.from(c.length.toString(16) + '\r\n' + c + '\r\n');
  srv = await scripted([
    'HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n',
    ...Array.from({ length: 66 }, () => frame(big)), // ~4.29MB, no terminal
  ]);
  try {
    await assert.rejects(() => call(srv, 6000), /tun-too-large/);
  } finally { await close(srv); }

  // 6. header that never completes past 4MB bails
  srv = await scripted(['HTTP/1.1 200 OK\r\nX-Junk: ' + 'y'.repeat(4200000)]);
  try {
    await assert.rejects(() => call(srv, 6000), /tun-too-large/);
  } finally { await close(srv); }
});

test('440 proxiedGet CONNECT-phase head >64KB without header end bails proxy-too-large', async () => {
  const junk = net.createServer(sock => {
    sock.once('data', () => {
      try { sock.write('HTTP/1.1 200 OK\r\nX-Junk: '); } catch (e) { return; }
      const chunk = 'z'.repeat(8192);
      const iv = setInterval(() => { try { sock.write(chunk); } catch (e) { clearInterval(iv); } }, 2);
      const stop = setTimeout(() => clearInterval(iv), 3000);
      stop.unref && stop.unref();
      sock.on('close', () => { clearInterval(iv); clearTimeout(stop); });
    });
    sock.on('error', () => { });
  });
  await new Promise(r => junk.listen(0, '127.0.0.1', r));
  try {
    const ctx = {
      Promise, URL, Buffer, Object, Number, Math, Error, String, Date, parseInt,
      process: { env: {} }, APIH: 'api.wecollege.net',
      setTimeout, clearTimeout,
      net, tls: require('node:tls'),
      UA: 'vidy-test', VIDY_REFERER: 'https://www.vidy.st/',
      SHARED_TLS_CTX: {},
      tlsSessGet: () => null, tlsSessPut: () => { }, tlsSessDrop: () => { },
      dechunk: b => b,
    };
    vm.createContext(ctx);
    vm.runInContext(namedFunction(serverSrc, 'proxiedGet'), ctx);
    const t0 = Date.now();
    await assert.rejects(
      () => ctx.proxiedGet(`127.0.0.1:${junk.address().port}`, 'https://example.com/test', 4000),
      /proxy-too-large/
    );
    assert.ok(Date.now() - t0 < 1500, '64KB head cap must bail well before proxy-timeout');
  } finally {
    await new Promise(r => junk.close(r));
  }
});

test('440 plUnzip: zip-bomb capped at 16MB, normal payloads untouched', () => {
  const ctx = { Buffer, require, console };
  vm.createContext(ctx);
  vm.runInContext(namedFunction(serverSrc, 'plUnzip'), ctx);

  const playlist = '#EXTM3U\n#EXTINF:4,x\nhttp://a/1.ts\n';
  assert.equal(ctx.plUnzip(zlib.gzipSync(Buffer.from(playlist))), playlist);
  assert.equal(ctx.plUnzip(Buffer.from('plain text')), 'plain text');

  // 17MB of zeros compresses to a few KB but inflates past the 16MB cap → '' (ERR_BUFFER_TOO_LARGE → catch)
  const bomb = zlib.gzipSync(Buffer.alloc(17 * 1024 * 1024));
  assert.ok(bomb.length < 64 * 1024, 'bomb input itself is tiny');
  assert.equal(ctx.plUnzip(bomb), '');

  // under the cap the full payload comes back — cap must not truncate legit content
  const ok = zlib.gzipSync(Buffer.alloc(10 * 1024 * 1024));
  assert.equal(ctx.plUnzip(ok).length, 10 * 1024 * 1024);
});

test('440 sideTablesPrune: stale-only cuts, FIFO caps, inflight kept, VYTRIEDR window respected', () => {
  const code = namedFunction(serverSrc, 'sideTablesPrune');
  const now = Date.now();
  const seed = env => {
    const ctx = {
      Date, Math, Number,
      process: { env: env || {} },
      VY_TRIED_TTL: () => 600000,
      VIDY_TRIED: new Map(),
      VLEAD: new Map(),
      VIDY_DROP: new Set(),
      HUB_DEAD: new Map(),
      M4U_TD_NEG: new Map(),
      RT_WARMED: new Map(),
      MM_RESOLVE_OK: new Map(),
      MM_RESOLVE_CHECKED: new Map(),
      M4U_TD_BG: new Map(),
    };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx;
  };

  // --- default env (VYTRIEDR=300000 → ttl=max(600000,300000)=600000) ---
  const ctx = seed();
  ctx.VIDY_TRIED.set('fresh', now - 60000);
  ctx.VIDY_TRIED.set('stale', now - 600001);
  ctx.VLEAD.set('live', { inflight: Promise.resolve(), ts: 0, dead: false });
  ctx.VLEAD.set('freshOk', { inflight: null, ts: now - 5000, dead: false });
  ctx.VLEAD.set('deadN', { inflight: null, ts: 0, dead: true });
  ctx.VLEAD.set('staleN', { inflight: null, ts: now - 60000, dead: false });
  for (let i = 0; i < 40100; i++) ctx.VIDY_DROP.add('p' + i);
  ctx.HUB_DEAD.set('old', now - 31 * 60000);
  ctx.HUB_DEAD.set('new', now - 60000);
  ctx.M4U_TD_NEG.set('old', now - 6 * 60000);
  ctx.M4U_TD_NEG.set('new', now - 4 * 60000);
  ctx.RT_WARMED.set('old', now - 301000);
  ctx.RT_WARMED.set('new', now - 299000);
  ctx.MM_RESOLVE_OK.set('old', now - 600001);
  ctx.MM_RESOLVE_OK.set('new', now - 590000);
  ctx.MM_RESOLVE_CHECKED.set('old', now - 600001);
  ctx.MM_RESOLVE_CHECKED.set('new', now - 590000);
  for (let i = 0; i < 5100; i++) ctx.M4U_TD_BG.set('k' + i, 1);

  const cut = vm.runInContext('sideTablesPrune()', ctx);
  assert.equal(cut, 208, 'exact stale-only cut count');

  // VIDY_TRIED: stale gone, fresh kept
  assert.deepEqual([...ctx.VIDY_TRIED.keys()], ['fresh']);
  // VLEAD: inflight + fresh cache kept; dead + TTL-stale non-inflight pruned
  assert.deepEqual([...ctx.VLEAD.keys()].sort(), ['freshOk', 'live']);
  // VIDY_DROP FIFO: exactly the oldest 100 evicted
  assert.equal(ctx.VIDY_DROP.size, 40000);
  assert.ok(!ctx.VIDY_DROP.has('p0') && !ctx.VIDY_DROP.has('p99'));
  assert.ok(ctx.VIDY_DROP.has('p100') && ctx.VIDY_DROP.has('p40099'));
  // age windows
  assert.deepEqual([...ctx.HUB_DEAD.keys()], ['new']);
  assert.deepEqual([...ctx.M4U_TD_NEG.keys()], ['new']);
  assert.deepEqual([...ctx.RT_WARMED.keys()], ['new']);
  assert.deepEqual([...ctx.MM_RESOLVE_OK.keys()], ['new']);
  assert.deepEqual([...ctx.MM_RESOLVE_CHECKED.keys()], ['new']);
  // M4U_TD_BG FIFO cap
  assert.equal(ctx.M4U_TD_BG.size, 5000);
  assert.ok(!ctx.M4U_TD_BG.has('k0') && ctx.M4U_TD_BG.has('k5099'));

  // --- VYTRIEDR=900000 widens the VIDY_TRIED window: an 11-min-old entry must SURVIVE ---
  const ctx2 = seed({ VYTRIEDR: '900000' });
  ctx2.VIDY_TRIED.set('mid', now - 660000);
  ctx2.VIDY_TRIED.set('old', now - 900001);
  const cut2 = vm.runInContext('sideTablesPrune()', ctx2);
  assert.equal(cut2, 1);
  assert.deepEqual([...ctx2.VIDY_TRIED.keys()], ['mid']);
});

test('440 VidRock (vr) + Cyneva (cy) stay the primary remote Texa sources', () => {
  // catalog order: vr + cy first among the texa remote sources
  assert.ok(serverSrc.includes("const TEXA_REMOTE_SOURCES = ['vr', 'cy', 'kh', 'as', 'mr', 'mdk', 'cg', 'cs'];"));
  // remoteTxKey defaults to vr for no-catalog and unmatched cards
  const iFn = serverSrc.indexOf('function remoteTxKey(c) {');
  assert.ok(iFn > 0);
  const fn = serverSrc.slice(iFn, serverSrc.indexOf('\n}', iFn));
  assert.ok(fn.includes("if (!c) return 'vr';"));
  assert.equal((fn.match(/return 'vr';/g) || []).length, 2);
  // config.html remote-source catalog keeps vr + cy with VidRock & Cyneva signatures
  const cfg = fs.readFileSync(path.join(root, 'config.html'), 'utf8');
  assert.ok(cfg.includes("['vr','VidRock','vidrock hls 1080p 720p multi audio subtitles nova lyra','ms',1]"));
  assert.ok(cfg.includes("['cy','Cyneva','cyneva hls 4k 1080p multi audio subtitles polaris nebula','ms',1]"));
  // first-tap remote-tx stub still defaults vr; config.test.js keeps vr + cy source cards + 2 tune chips
  const ft = fs.readFileSync(path.join(root, 'tools/stream-tests/test-first-tap-11_5s-all-sources.cjs'), 'utf8');
  assert.ok(ft.includes("remoteTxKey: c => (c && c._txSrc) || 'vr',"));
  const ct = fs.readFileSync(path.join(root, 'config.test.js'), 'utf8');
  assert.ok(ct.includes("getElementById('card-vr')"));
  assert.ok(ct.includes("getElementById('tune-vr')&&chips('tune-vr').length===2"));
  assert.ok(ct.includes("getElementById('card-cy')"));
});

console.log('audit-440 loaded');
