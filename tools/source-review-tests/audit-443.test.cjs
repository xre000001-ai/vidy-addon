// v1.34.443 — first-tap wall hardening after the ">11.5s / >20s" audit:
//   (1) RT same-title join follower/leader timers derived from SDL_MS (were 14500/15000 —
//       the only foreground response paths that could exceed the 11.5s wall);
//   (2) fg deadline SDL_MS-450 + grace150 + ~400ms post-processing reserve <= 11500;
//   (3) bg/slow harvest runs (windows up to 26s) no longer move SRC_STATS.avgMs or
//       /_health.lastreq — those aggregates now mean foreground only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const serverSrc = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));

test('443 version pin', () => {
  assert.equal(pkgJson.version, '1.34.443');
  assert.ok(serverSrc.includes(`const VERSION = '${pkgJson.version}';`));
});

test('443 wall budget: deadline SDL_MS-450 + grace150 + 400ms post reserve fits inside 11.5s', () => {
  const routeStart = serverSrc.indexOf('// ── tmdb-নেটিভ-আইডি-স্ট্রিম');
  const subStart = serverSrc.indexOf('// ── subtitles-রিসোর্স', routeStart);
  assert.ok(routeStart > 0 && subStart > routeStart);
  const slice = serverSrc.slice(routeStart, subStart);
  const tight = slice.match(/: SDL_MS - 450, p, \(cfg && \(cfg\.__bg \|\| cfg\.__slow\)\) \? 0 : Number\(process\.env\.SDLGRACE \|\| 150\)\)\.then\(/g) || [];
  assert.equal(tight.length, 5, 'all 5 fg routes use the re-tightened deadline');
  assert.ok(!serverSrc.includes('SDL_MS - 250'), 'old -250 deadline fully replaced');
  const SDL = 11400;
  assert.ok(SDL - 450 + 150 + 400 <= 11500, 'deadline+grace+post reserve stays under the wall');
  assert.equal((slice.match(/Number\(process\.env\.SDLBG \|\| 11500\)/g) || []).length, 5, 'bg window unchanged');
  assert.equal((slice.match(/Number\(process\.env\.SDLSLOW \|\| 26000\)/g) || []).length, 5, 'slow window unchanged (bg-only)');
});

test('443 RT same-title join: follower and leader timers come from SDL_MS (wall), not 14500/15000', () => {
  const a = serverSrc.indexOf('const kRT = sresKey(p, cfg);');
  const b = serverSrc.indexOf("if (p === '/_health')", a);
  assert.ok(a > 0 && b > a, 'RT join block found');
  const block = serverSrc.slice(a, b);
  assert.ok(block.includes('}, SDL_MS + 100);'), 'follower jtm + leader killer derive from SDL_MS+100');
  assert.equal((block.match(/SDL_MS \+ 100/g) || []).length, 2, 'both timers use the wall');
  assert.ok(!block.includes('14500'), 'no 14.5s follower wait left');
  assert.ok(!block.includes('}, 15000)'), 'no 15s leader killer left');
});

test('443 stats hygiene: bg/slow runs skip avgMs and must not reassign /_health.lastreq', () => {
  // srcStatRec call passes -1 for bg/slow; EWMA guarded by ms >= 0
  assert.ok(serverSrc.includes('srcStatRec(x.key, (v || []).length, (BGX || SLOWX) ? -1 : Date.now() - t0);'),
    'bg/slow settle no longer feeds avgMs');
  assert.ok(serverSrc.includes('if (ms >= 0) e.ms = Math.round('), 'EWMA update guarded');
  // LR stays the foreground record
  assert.ok(serverSrc.includes('if (!(BGX || SLOWX)) LR = reqLR;'), 'bg/slow does not reassign LR');
  assert.ok(serverSrc.includes('if (!(cfg && (cfg.__bg || cfg.__slow))) { LR.el = ms;'),
    'sendStreams does not overwrite LR for bg/slow');
});

test('443 srcStatRec behaviour: -1 keeps avgMs, still counts calls/cards/streak0', () => {
  const a = serverSrc.indexOf('const SRC_STATS = new Map();');
  const b = serverSrc.indexOf('const SRC_CAP_EX', a);
  assert.ok(a > 0 && b > a, 'srcStatRec slice found');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(serverSrc.slice(a, b) + ';globalThis.rec=srcStatRec;globalThis.ST=SRC_STATS', ctx);
  ctx.rec('k', 2, 5000); // fg settle at 5s
  let e = ctx.ST.get('k');
  assert.equal(e.ms, 5000);
  assert.equal(e.calls, 1);
  assert.equal(e.cards, 2);
  ctx.rec('k', 0, -1); // bg/slow run — timing withheld
  e = ctx.ST.get('k');
  assert.equal(e.ms, 5000, 'bg/slow must not move avgMs');
  assert.equal(e.calls, 2, 'calls still count');
  assert.equal(e.cards, 2, 'cards still count');
  assert.equal(e.streak0, 1, 'streak0 still counts');
  ctx.rec('k', 3, 7000); // fg again
  e = ctx.ST.get('k');
  assert.ok(e.ms > 5000 && e.ms < 7000, 'fg EWMA resumes normally');
});
