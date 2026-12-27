'use strict';
// Round 5 (v1.34.536) regression guards: memory relief, M4U vcloud/GDFlix/M4UMH, strict nethex pool-only
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const runtimeIdxSrc = fs.readFileSync(path.join(root, 'tools/mls-index-lab/runtime_index.js'), 'utf8');
const poolSrc = fs.readFileSync(path.join(root, 'nethex/mb-lib/pool.js'), 'utf8');
const epMatrixSrc = fs.readFileSync(path.join(root, 'nethex/mb-lib/episode-matrix.js'), 'utf8');
const playV2Src = fs.readFileSync(path.join(root, 'nethex/mb-lib/play-v2.js'), 'utf8');

test('536 memory relief: VYTARGET=140 hysteresis, M4P_GEO/M4H_GEO bounded + purged, nethex 160MB heap cap, slim MLS rows', () => {
  assert.ok(serverSrc.includes("if (!process.env.VYTARGET) process.env.VYTARGET = '140';"));
  assert.ok(serverSrc.includes('_vyPaused') && serverSrc.includes('VYHYST || 100'));
  assert.ok(serverSrc.includes('if (M4P_GEO.size > 6)'));
  assert.ok(serverSrc.includes('if (M4H_GEO.size > 8) M4H_GEO.clear();'));
  assert.ok(serverSrc.includes('step(() => clear(M4P_GEO)); step(() => clear(M4H_GEO));'));
  assert.ok(serverSrc.includes("'--max-old-space-size=160', path.join(__dirname, 'nethex', 'server.js')"));
  assert.ok(serverSrc.includes('MM_RESOLVE_COOL_UNTIL = Date.now() + 1800000'));
  assert.ok(runtimeIdxSrc.includes('for(let b=0;b<16;b+=4)'));
  assert.ok(!runtimeIdxSrc.includes('const shards=await Promise.all(manifest.shards.map'));
});

test('536 Movies4u fixes: vcloud SRC_PROBE + SOCKS5 lists, non-GD GDFlix allowed under M4UNOGD=1, M4UMH enabled by default', () => {
  assert.ok(serverSrc.includes("vcloud: { u: () => 'https://vcloud.my/"));
  assert.ok(serverSrc.includes("socks5://"));
  assert.ok(serverSrc.includes("String(process.env.M4UMH || '') !== '0'"));
  assert.ok(serverSrc.includes("const vcMax = process.env.M4UNOGD === '1' ? 4 : 2;"));
  assert.ok(serverSrc.includes("const fallbackKinds = ['V-Cloud', 'GDFlix', 'V-Drive'];"));
});

test('536 MovieBox nethex enforces strict proxy-pool-only with no direct fallback', () => {
  assert.ok(poolSrc.includes('throw new Error("no-proxy-exits");'));
  assert.ok(!poolSrc.includes('return undiciFetch(url, fetchOpts);'));
  assert.ok(!epMatrixSrc.includes('"direct"'));
  assert.ok(playV2Src.includes('if (!exitKey || exitKey === "direct") throw new Error("proxy-required");'));
});
