/* v1.34.450 — vidy observability pins (user: "vidy theke kono stream pacchi na, 41 & 46 version e").
   Vidy was invisible to /_srcstats (srcStatRec only ran for the withSources x.key list),
   so a prod zero-vidy outage could only be seen via /_diag. Now:
   1) withSources records srcStatRec('vidy', n, ms|-1) at the foreground settle site —
      calls/cards/streak0/avgMs become the first triage signal (avgMs≈0 ⇒ vOn=0/immediate-empty;
      long avgMs ⇒ sessions running and failing; cards>0 ⇒ delivering).
   2) LAST_SRC gains `v` (vidy card count) so /_lastsrc distinguishes vidy from other sources. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');

test('withSources records vidy into SRC_STATS at the foreground settle site', () => {
  const d = src.indexOf("diag('vidy', 'foreground n='");
  assert.ok(d > 0, 'missing foreground diag');
  const tail = src.slice(d, d + 700);
  assert.ok(/srcStatRec\('vidy', \(cards \|\| \[\]\)\.length, \(cfg && \(cfg\.__bg \|\| cfg\.__slow\)\) \? -1 : Date\.now\(\) - t0\)/.test(tail),
    'srcStatRec(vidy) directly after the foreground diag, bg/slow → -1 (443 convention)');
  assert.ok(tail.indexOf("srcStatRec('vidy'") < tail.indexOf('if (!live.length)'), 'record before the all-disabled early return too');
});

test('srcstats endpoint renders vidy once recorded (iterates SRC_STATS)', () => {
  const e = src.indexOf("p === '/_srcstats'");
  assert.ok(e > 0, 'missing /_srcstats');
  const body = src.slice(e, e + 500);
  assert.ok(body.includes('for (const [k, e] of SRC_STATS)'), 'endpoint iterates the map — vidy key appears automatically');
  assert.ok(body.includes('streak0: e.streak0') && body.includes('cap: srcCapFor'), 'calls/cards/avgMs/streak0/cap shape');
  // recording must not feed behavior: srcCapFor/S0BLOCK only act on the x.key scheduler, never on a 'vidy' key
  assert.ok(!/srcCapFor\('vidy'/.test(src) && !/_recentProd\('vidy'/.test(src), 'no behavioral consumer of the vidy key');
});

test('LAST_SRC carries v (vidy card count) for /_lastsrc triage', () => {
  const l = src.indexOf('LAST_SRC = { ts:');
  assert.ok(l > 0, 'missing LAST_SRC assignment');
  const line = src.slice(l, src.indexOf('\n', l));
  assert.ok(line.includes('v: (cards || []).length'), 'v field = vidy cards');
  assert.ok(line.includes('cards: all.length') && line.includes('src: live.map'), 'total + per-source fields kept');
});
