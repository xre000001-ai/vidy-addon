// MovieBox Play v2 crypto session + AES-256-GCM / HMAC-SHA256 client
// Mirrors https://movieboxonline.net/_nuxt/DdxowAyc.js

import crypto from "node:crypto";
import { SITE, UA, commonHeaders } from "./upstream.js";
import { fetchWithExit } from "./pool.js";

const SESSION_PATH = "/wefeed-h5api-bff/play/crypto/session";
const PLAY_V2_PATH = "/wefeed-h5api-bff/subject/play/v2";

// Sessions are IP-bound on MovieBox (`IP_MISMATCH` if exit IP changes).
// Cache one negotiated crypto session per exit key ("direct" or proxy URL).
const _sessions = new Map();
const _inflightSess = new Map();

function u32be(n) {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}

function lenStr(s) {
  const b = Buffer.from(String(s || ""), "utf8");
  return Buffer.concat([u32be(b.length), b]);
}

function buildFingerprint(detailPath) {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      d: {
        h: 8,
        m: 8,
        s: [1920, 1080],
        t: "UTC",
        l: ["en-US", "en"],
        p: "Linux x86_64",
        w: false,
      },
      url: `${SITE}/play/${detailPath || ""}`,
      pId: "ssr-movieboxClub",
    }),
    "utf8"
  ).toString("base64");
}

function signQuery(urlObj, session, requestId, ts) {
  const pairs = [...urlObj.searchParams.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  const canon = Buffer.concat([
    Buffer.from("wefeed-play-sign-v1", "utf8"),
    u32be(pairs.length),
    ...pairs.flatMap(([k, v]) => [lenStr(k), lenStr(v)]),
    lenStr(session.kid),
    lenStr(requestId),
    lenStr("1"),
    lenStr(ts),
  ]);
  return crypto
    .createHmac("sha256", session.hmacKey)
    .update(canon)
    .digest("base64url");
}

function decryptPlayCipher(d, session, requestId) {
  if (!d || typeof d !== "object" || !d.iv || !d.ciphertext) {
    throw new Error("invalid-cipher-payload");
  }
  const iv = Buffer.from(d.iv, "base64url");
  const ctAll = Buffer.from(d.ciphertext, "base64url");
  if (iv.length !== 12 || ctAll.length < 16) {
    throw new Error("bad-cipher-encoding");
  }
  const ct = ctAll.subarray(0, ctAll.length - 16);
  const tag = ctAll.subarray(ctAll.length - 16);
  const aad = Buffer.from(
    JSON.stringify([1, session.kid, session.site, requestId]),
    "utf8"
  );
  const dec = crypto.createDecipheriv("aes-256-gcm", session.aesKey, iv);
  dec.setAAD(aad);
  dec.setAuthTag(tag);
  const plainBuf = Buffer.concat([dec.update(ct), dec.final()]);
  return JSON.parse(plainBuf.toString("utf8"));
}

function sessionUsable(sess) {
  if (!sess) return false;
  if (sess.mode === "plaintext") return true;
  const serverNow = Date.now() + (sess.serverTimeOffsetMs || 0);
  return sess.expiresAt * 1000 > serverNow + 15000;
}

async function negotiateSession(exitKey, token = "", timeoutMs = 3400) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const pubB64u = ecdh.getPublicKey(null, "uncompressed").toString("base64url");
  const hdrs = {
    ...commonHeaders(`${SITE}/`),
    "Content-Type": "application/json",
    "X-Request-Lang": "en",
  };
  if (token) hdrs.Authorization = `Bearer ${token}`;

  const r = await fetchWithExit(
    `${SITE}${SESSION_PATH}`,
    {
      method: "POST",
      headers: hdrs,
      body: JSON.stringify({ v: 1, client_public_key: pubB64u }),
      timeoutMs,
    },
    exitKey
  );
  if (!r || !r.ok) throw new Error(`session-http-${r ? r.status : 0}`);
  const j = JSON.parse(r.text);
  if (!j || j.code !== 0) throw new Error(j?.reason || j?.message || "session-biz-err");
  if (j.mode === "plaintext") {
    const serverTime = Number(j.server_time) || Math.floor(Date.now() / 1000);
    return {
      mode: "plaintext",
      kid: "",
      site: "",
      expiresAt: Number.MAX_SAFE_INTEGER,
      serverTimeOffsetMs: serverTime * 1000 - Date.now(),
    };
  }
  const c = j.crypto;
  if (!c || c.status !== "ok") throw new Error(c?.reason || "session-crypto-err");
  const shared = ecdh.computeSecret(Buffer.from(c.server_public_key, "base64url"));
  const salt = Buffer.from(c.salt, "base64url");
  const aesKey = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      shared,
      salt,
      Buffer.from(JSON.stringify(["wefeed-play", 1, c.kid, c.site])),
      32
    )
  );
  const hmacKey = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      shared,
      salt,
      Buffer.from(JSON.stringify(["wefeed-play-sign", 1, c.kid, c.site])),
      32
    )
  );
  const serverTime = Number(c.server_time ?? j.server_time) || Math.floor(Date.now() / 1000);
  const sess = {
    mode: "encrypted",
    kid: c.kid,
    site: c.site,
    expiresAt: Number(c.expires_at),
    serverTimeOffsetMs: serverTime * 1000 - Date.now(),
    aesKey,
    hmacKey,
  };
  if (_sessions.size >= 120) _sessions.delete(_sessions.keys().next().value);
  _sessions.set(exitKey, sess);
  return sess;
}

async function ensureSession(exitKey, token = "", timeoutMs = 3400) {
  const cached = _sessions.get(exitKey);
  if (sessionUsable(cached)) return cached;
  const inKey = `${exitKey}|${token ? 1 : 0}`;
  const infl = _inflightSess.get(inKey);
  if (infl) return infl;
  const p = negotiateSession(exitKey, token, timeoutMs).finally(() => {
    if (_inflightSess.get(inKey) === p) _inflightSess.delete(inKey);
  });
  _inflightSess.set(inKey, p);
  return p;
}

export async function fetchPlayV2({
  subjectId,
  detailPath,
  se = 0,
  ep = 0,
  token = "",
  exitKey = "",
  timeoutMs = 3600,
} = {}) {
  if (!exitKey || exitKey === "direct") throw new Error("proxy-required");
  const u = new URL(`${SITE}${PLAY_V2_PATH}`);
  u.search = new URLSearchParams({
    subjectId: String(subjectId || ""),
    se: String(Number(se) || 0),
    ep: String(Number(ep) || 0),
    detailPath: String(detailPath || ""),
    streamSignType: "1",
  }).toString();

  const callOnce = async (sess) => {
    const hdrs = {
      "User-Agent": UA,
      Accept: "application/json",
      Origin: SITE,
      Referer: `${SITE}/play/${detailPath || ""}`,
      "X-Client-Info": '{"timezone":"Africa/Lagos"}',
      "X-Request-Lang": "en",
      "x-fetc-url": "h5sec\u00a0",
      "X-Play-Fingerprint": buildFingerprint(detailPath),
    };
    if (token) hdrs.Authorization = `Bearer ${token}`;

    let requestId = "";
    if (sess.mode !== "plaintext") {
      requestId = crypto.randomBytes(16).toString("base64url");
      const ts = String(Math.floor((Date.now() + (sess.serverTimeOffsetMs || 0)) / 1000));
      const sig = signQuery(u, sess, requestId, ts);
      hdrs["X-Play-Key-Id"] = sess.kid;
      hdrs["X-Play-Request-Id"] = requestId;
      hdrs["X-Play-Sign-Version"] = "1";
      hdrs["X-Play-Timestamp"] = ts;
      hdrs["X-Play-Signature"] = sig;
    }

    const r = await fetchWithExit(u.toString(), { method: "GET", headers: hdrs, timeoutMs }, exitKey);
    if (!r || !r.ok) {
      let reason = "";
      try { reason = JSON.parse(r?.text || "{}")?.reason || ""; } catch {}
      const err = new Error(reason || `playv2-http-${r ? r.status : 0}`);
      err.reason = reason;
      err.status = r ? r.status : 0;
      throw err;
    }
    const j = JSON.parse(r.text);
    if (j?.code !== 0) {
      const err = new Error(j?.reason || j?.message || "playv2-biz-err");
      err.reason = j?.reason || "";
      throw err;
    }
    if (sess.mode === "plaintext") return j.data || {};
    return decryptPlayCipher(j.data, sess, requestId);
  };

  let sess = await ensureSession(exitKey, token, timeoutMs);
  try {
    return await callOnce(sess);
  } catch (err) {
    if (["KEY_MISSING", "KEY_EXPIRED_OR_NOT_FOUND", "IP_MISMATCH"].includes(err?.reason || "")) {
      _sessions.delete(exitKey);
      sess = await ensureSession(exitKey, token, timeoutMs);
      return await callOnce(sess);
    }
    throw err;
  }
}
