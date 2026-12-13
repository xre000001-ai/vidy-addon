// audit-517 — legacy-self-origin নির্মূল (ইউজার: "Kono media relay ba token Jai hoi arena workspace
// theke gele kintu cholbe na" + "vidy full source revise"): কার্ড/টোকেন-URL আর পুরনো-অ্যাপ-hardcode-এ
// যাবে না — SELF_PUB-লার্ন + serve-time normalise + সেলফ-পিং-ডাইনামিক।
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

function extractFn(name) {
  let i = src.indexOf('function ' + name);
  const ai = src.indexOf('async function ' + name);
  if (ai >= 0 && (i < 0 || ai < i)) i = ai;
  assert.ok(i >= 0, 'fn পাওয়া-যায়নি: ' + name);
  let depth = 0, j = -1, started = false;
  for (let k = i; k < src.length; k++) {
    if (src[k] === '{') { depth++; started = true; }
    else if (src[k] === '}') { depth--; if (started && !depth) { j = k + 1; break; } }
  }
  return src.slice(i, j);
}

function buildEnv() {
  const sandbox = { URL, URLSearchParams, console, Buffer, Promise, Date, JSON, RegExp, String };
  sandbox.SELF_PUB = '';
  sandbox.PUB_BASE_DEF = 'https://293c2a7d7dd6-phoenix.baby-beamup.club';
  sandbox.selfPub = function () { return sandbox.SELF_PUB; };
  vm.createContext(sandbox);
  vm.runInContext(extractFn('originOf'), sandbox);
  return sandbox;
}

test('517 ORIGIN: dotted baby-beamup host → নিজ-অরিজিন + লার্ন', () => {
  const s = buildEnv();
  const out = vm.runInContext(`originOf({ headers: { host: '293c2a7d7dd6-phoenix.baby-beamup.club' } })`, s);
  assert.strictEqual(out, 'https://293c2a7d7dd6-phoenix.baby-beamup.club');
  assert.strictEqual(vm.runInContext('SELF_PUB', s), 'https://293c2a7d7dd6-phoenix.baby-beamup.club', 'SELF_PUB লার্ন-হয়েছে');
});

test('517 ORIGIN: dot-less internal host → লার্নড-নিজ-অরিজিন', () => {
  const s = buildEnv();
  vm.runInContext(`originOf({ headers: { host: '293c2a7d7dd6-phoenix.baby-beamup.club' } })`, s);
  const out = vm.runInContext(`originOf({ headers: { host: 'phoenix' } })`, s);
  assert.strictEqual(out, 'https://293c2a7d7dd6-phoenix.baby-beamup.club');
  assert.ok(!out.includes('b6b9be98422f'), 'other-app hardcode ফিরে-আসে-নি');
});

test('517/518 ORIGIN: কোনো-ট্রাফিক-নেই → নিজের-PUB_BASE_DEF', () => {
  const s = buildEnv();
  const out = vm.runInContext(`originOf({ headers: { host: 'phoenix' } })`, s);
  assert.strictEqual(out, 'https://293c2a7d7dd6-phoenix.baby-beamup.club');
  assert.ok(!out.includes('b6b9be98422f'), 'other-app host ফিরে-আসে-নি');
});

test('517 ORIGIN: x-forwarded-host তালিকার-প্রথমটা', () => {
  const s = buildEnv();
  const out = vm.runInContext(`originOf({ headers: { 'x-forwarded-host': 'a.example.com, b.example.com' } })`, s);
  assert.strictEqual(out, 'https://a.example.com');
});

test('517 SRC: serve-time legacy-host normalise + mint-base + self-ping', () => {
  assert.ok(src.includes("293c2a7d7dd6-phoenix|b6b9be98422f-phoenix-build"), 'gwRewriteBody-serve-time-rewrite');
  assert.ok(src.includes("origin || VSP_PUB || selfPub() || PUB_BASE_DEF"), 'pubBase লার্নড→নিজ-PUB_BASE_DEF');
  assert.ok(/const PUB_BASE_DEF = process\.env\.PUBBASE \|\| 'https:\/\/293c2a7d7dd6-phoenix\.baby-beamup\.club'/.test(src), 'PUB_BASE_DEF=নিজের-অ্যাপ');
  assert.ok(src.includes("'x-forwarded-host': _xfh"), 'bg-loopback origin-বহন');
  assert.ok(/\[A-Za-z0-9_~\.-\]\{6,6000\}/.test(src), 'tm2-টোকেন-ডট-সচল');
  assert.ok(src.includes("if (p === '/_origin')"), '/_origin ডায়াগ-রুট');
  assert.ok(!/host = 'b6b9be98422f-/.test(src), 'originOf-fallback-other-app-মুছা' );
  assert.ok((src.match(/\|\| selfPub\(\) \|\| PUB_BASE_DEF/g) || []).length >= 3, 'mint-base ×৩ লার্নড-অগ্রাধিকার');
  assert.ok(src.includes('const SU = SELF_URL_ENV || ((selfPub()'), 'self-ping ডাইনামিক');
  const cfg = fs.readFileSync(path.join(root, 'config.html'), 'utf8');
  assert.ok(!cfg.includes('293c2a7d7dd6'), 'config.html legacy-fallback নেই');
});

test('517 VER: version-mirror + bake অক্ষত', () => {
  const srvVer = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  assert.ok(srvVer, 'VERSION parseable');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, srvVer, 'package.json mirrors server VERSION');
  const bi = fs.readFileSync(path.join(root, 'BUILD_ID'), 'utf8');
  assert.ok(/bake=vidy_px_verified\.json n=229/.test(bi), 'pool-bake রেকর্ড');
  assert.ok(/legacy-self-origin/.test(bi), 'self-origin fix রেকর্ড');
  const vpool = JSON.parse(fs.readFileSync(path.join(root, 'vidy_px_verified.json'), 'utf8'));
  assert.ok(Object.keys(vpool).length >= 225, 'bake নোড ≥225 (reset-নেই-র-উৎস)');
});
