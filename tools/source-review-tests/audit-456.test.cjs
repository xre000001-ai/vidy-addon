/* v1.34.456 — proxy accumulation fixes (user: "amader problem proxy besi joma hoi na",
   "thik thak source theke collect korte hobe"). Four logic fixes, nothing else touched:
   A) vidyNodeOk refreshes PX_LASTOK — vidy-verified (hottest) nodes are never generic-stale-cut
      while they keep answering (wave VYEXCL skips them, probePool starves under load).
   B) probePool self-resumes: top-gate and mid-sweep interrupt schedule a retry (single-flight
      timer) — under sustained streams the 5min interval alone could never refresh LASTOK,
      so the wave cut drained the pool toward the 120 floor.
   C) prunePool splices only dead members from the CURRENT pool — the old snapshot rebuild
      wiped entries enrich had added mid-sweep and resurrected entries the wave had cut
      (the accumulation race).
   D) wave cut never runs while INFLIGHT_STREAM > 0 — no mass-cut while refresh is starved.
   Invariants pinned: enrich admission gate (ms<2500 / generate_204) untouched, PX_BASE_N
   keep-first merge untouched, floor 120 untouched. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');

test('A: vidyNodeOk refreshes PX_LASTOK (verified nodes survive generic cut)', () => {
  const i = src.indexOf('function vidyNodeOk(');
  assert.ok(i > 0, 'vidyNodeOk exists');
  const body = src.slice(i, src.indexOf('\n}', i));
  assert.ok(body.includes('PX_LASTOK.set(px, Date.now())'), 'LASTOK refresh in vidyNodeOk');
  assert.ok(body.includes('VIDY_OK.set(px, e)'), 'still records the verified node');
});

test('B: probePool self-resumes on gate + on mid-sweep interrupt (single-flight)', () => {
  assert.ok(src.includes('function probePoolResume(ms)'), 'resume scheduler exists');
  assert.ok(/if \(_probeResume\) return;/.test(src), 'single-flight resume timer');
  const i = src.indexOf('async function probePool(');
  assert.ok(i > 0, 'probePool exists');
  const body = src.slice(i, src.indexOf('function prunePool('));
  assert.ok(body.includes('probePoolResume(60000)'), 'top-gate schedules resume');
  assert.ok(body.includes('interrupted = true; break;'), 'interrupt flagged');
  assert.ok(body.includes('probePoolResume(30000)'), 'interrupt schedules resume');
  assert.ok(body.includes('_probePoolBusy = true'), 'busy flag kept');
});

test('C: prunePool splices dead only — no snapshot rebuild of POOL', () => {
  const i = src.indexOf('function prunePool(snap)');
  assert.ok(i > 0, 'prunePool exists');
  const body = src.slice(i, src.indexOf('\n}', i) + 2);
  assert.ok(!body.includes('POOL.length = 0'), 'no wholesale rebuild (fresh enrich survives)');
  assert.ok(body.includes('POOL.splice(i, 1)'), 'splice-based removal');
  assert.ok(body.includes('goodN >= 3'), 'all-dead guard kept (reboot-retry)');
  assert.ok(body.includes('dset.has(POOL[i].px)'), 'dead set from snapshot only');
});

test('D: wave cut gated on INFLIGHT_STREAM — no cutting during serve', () => {
  const i = src.indexOf('let cut = 0;');
  assert.ok(i > 0, 'cut block located');
  const body = src.slice(i, src.indexOf('pxSiteSave()', i));
  assert.ok(body.includes('if (INFLIGHT_STREAM === 0)'), 'cut gated on zero inflight');
  assert.ok(body.includes('POOL.length > 120'), 'floor 120 intact');
  assert.ok(body.includes('> 600000)'), 'staleness threshold intact');
});

test('invariants: admission gate + base-merge + source lists untouched', () => {
  assert.ok(src.includes('r2(ms < 2500 ? { px, ms } : null)'), 'admission ms<2500 intact');
  assert.ok(src.includes("PX_PROBE_URL = 'https://www.google.com/generate_204'"), 'probe URL intact');
  assert.ok(/const base = POOL\.slice\(0, Math\.min\(PX_BASE_N, POOL\.length\)\)/.test(src), 'base keep-first intact');
  assert.ok(src.includes('const QLISTS = ['), 'measured quality lists intact');
  assert.ok(src.includes('pxRawPush(cands)'), 'raw push (vidy training feed) intact');
});
