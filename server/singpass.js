// Signing in with Singpass (Myinfo v5, FAPI 2.0), used once at sign-up to check a student's real name and age.
//
//   GET /auth/start?return=<page on the Carriage site>   starts a sign-in and sends the person to Singpass
//   GET /auth/callback                                     Singpass sends them back here; we check everything and
//                                                          return them to Carriage with a signed "verified" ticket
//
// How it works (see https://docs.developer.singpass.gov.sg, Integration Guide):
//  1. /auth/start makes fresh one-time values (state, nonce, PKCE verifier and a DPoP key), pushes the request to
//     Singpass (PAR) and keeps those values in an encrypted cookie for up to 10 minutes.
//  2. Singpass sends the person back to /auth/callback with a code. We swap it for tokens (token request), open the
//     encrypted ID token with AUTH_ENC_KEY, check Singpass's signature, then fetch name and date of birth (userinfo).
//  3. Only 16 to 18-year-olds get through. They go back to Carriage with "#singpass=<ticket>": their name, date of
//     birth, age and Singpass ID, signed by this server so it can trust the ticket later. Anyone else gets
//     "#singpass-error=<reason>" and none of their details.
//
// Secrets: AUTH_SIG_KEY (signs our requests), AUTH_ENC_KEY (opens Singpass's answers), AUTH_SESSION_KEY (locks the
// sign-in cookie and signs tickets). Optional variables: SINGPASS_ISSUER and SINGPASS_CLIENT_ID (default: staging).

const STAGING_ISSUER = "https://stg-id.singpass.gov.sg/fapi";
const STAGING_CLIENT_ID = "wlWCJN3d7mtPT097UJni5GHJUgKOMeyw";   // the App ID from the Singpass Developer Portal
const SCOPES = "openid name dob";
const JWT_BEARER = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
const COOKIE = "carriage_sp";
const SESSION_SECONDS = 600;          // Singpass gives people up to 10 minutes to sign in
const TICKET_SECONDS = 86400;         // the app has a day to finish signing up with the ticket
const DEFAULT_SITE = "https://carriage-eob.pages.dev";
export const AGE_MIN = 16, AGE_MAX = 18;

const enc = new TextEncoder(), dec = new TextDecoder();
const now = () => Math.floor(Date.now() / 1000);

export const b64u = bytes => {
  let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const fromB64u = str => Uint8Array.from(atob(String(str).replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const json64 = obj => b64u(enc.encode(JSON.stringify(obj)));
const unjson64 = str => JSON.parse(dec.decode(fromB64u(str)));
const random = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async data => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data));
const concat = (...arrays) => { const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0)); let i = 0; for (const a of arrays) { out.set(a, i); i += a.length; } return out; };

export const settings = env => ({
  issuer: String(env.SINGPASS_ISSUER || STAGING_ISSUER).trim().replace(/\/$/, ""),
  clientId: String(env.SINGPASS_CLIENT_ID || STAGING_CLIENT_ID).trim(),
});
const missingSecrets = env => ["AUTH_SIG_KEY", "AUTH_ENC_KEY", "AUTH_SESSION_KEY"].filter(k => !env[k]);

// ---------- Singpass's public settings and keys (cached while this copy of the server runs) ----------
const cache = { discovery: {}, keys: {} };
export async function discovery(issuer) {
  const hit = cache.discovery[issuer];
  if (hit && Date.now() - hit.at < 3600e3) return hit.doc;
  const res = await fetch(issuer + "/.well-known/openid-configuration", { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`discovery_${res.status}`);
  const doc = await res.json();
  if (doc.issuer !== issuer) throw new Error("discovery_issuer_mismatch");
  cache.discovery[issuer] = { doc, at: Date.now() };
  return doc;
}
async function singpassKey(jwksUri, kid) {
  for (const fresh of [false, true]) {
    let hit = cache.keys[jwksUri];
    if (fresh || !hit || Date.now() - hit.at > 3600e3) {
      const res = await fetch(jwksUri, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`singpass_keys_${res.status}`);
      hit = cache.keys[jwksUri] = { keys: (await res.json()).keys || [], at: Date.now() };
    }
    const k = hit.keys.find(k => k.kid === kid && (k.use || "sig") === "sig" && k.kty === "EC" && k.crv === "P-256");
    if (k) return crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: k.x, y: k.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  }
  throw new Error("singpass_key_not_found");
}

// ---------- Our own keys ----------
const readJwk = secret => JSON.parse(String(secret).trim());
async function signingKey(env) {
  const k = readJwk(env.AUTH_SIG_KEY);
  return { kid: k.kid, key: await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: k.x, y: k.y, d: k.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]) };
}
// The sign-in cookie and the tickets use keys made from AUTH_SESSION_KEY, one for each job
async function sessionKeys(env) {
  const base = await crypto.subtle.importKey("raw", fromB64u(String(env.AUTH_SESSION_KEY).trim()), "HKDF", false, ["deriveKey"]);
  const derive = (info, alg, usages) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) }, base, alg, false, usages);
  return {
    cookie: await derive("carriage singpass cookie v1", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]),
    ticket: await derive("carriage verified ticket v1", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign", "verify"]),
  };
}

// ---------- Signed tokens (JWS) ----------
async function signES256(header, payload, key) {
  const input = json64(header) + "." + json64(payload);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(input));
  return input + "." + b64u(sig);
}
// Proves to Singpass that a request comes from Carriage (private_key_jwt). Lives at most 2 minutes; we use 1.
async function clientAssertion(env, cfg) {
  const { key, kid } = await signingKey(env), iat = now();
  return signES256({ alg: "ES256", typ: "JWT", kid }, { iss: cfg.clientId, sub: cfg.clientId, aud: cfg.issuer, iat, exp: iat + 60, jti: crypto.randomUUID() }, key);
}
// DPoP: proves each request comes from whoever holds this sign-in's one-time key
async function newDpopKey() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { kty, crv, x, y, d };
}
async function dpopProof(dpopJwk, htm, htu, extra = {}) {
  const { kty, crv, x, y, d } = dpopJwk, iat = now();
  const key = await crypto.subtle.importKey("jwk", { kty, crv, x, y, d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return signES256({ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } }, { htm, htu, iat, exp: iat + 60, jti: crypto.randomUUID(), ...extra }, key);
}
// Sends a request with a DPoP proof. If Singpass asks for a DPoP nonce, tries once more with it.
async function withDpop(url, dpopJwk, makeRequest, extra = {}) {
  let res, nonce;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { method, headers = {}, body } = await makeRequest();
    const proof = await dpopProof(dpopJwk, method, url, nonce ? { ...extra, nonce } : extra);
    res = await fetch(url, { method, headers: { ...headers, DPoP: proof, accept: "application/json" }, body });
    nonce = res.headers.get("DPoP-Nonce");
    if (!(nonce && (res.status === 400 || res.status === 401))) break;
  }
  return res;
}

// ---------- Opening Singpass's answers: JWE (ECDH-ES+A*KW) around a JWS (ES256) ----------
async function concatKdf(z, alg, bits, apu, apv) {
  const u32 = n => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const withLength = b => concat(u32(b.length), b);
  const other = concat(withLength(enc.encode(alg)), withLength(apu ? fromB64u(apu) : new Uint8Array()), withLength(apv ? fromB64u(apv) : new Uint8Array()), u32(bits));
  return (await sha256(concat(u32(1), z, other))).slice(0, bits / 8);
}
const CEK_BITS = { "A128CBC-HS256": 256, "A256CBC-HS512": 512, "A128GCM": 128, "A192GCM": 192, "A256GCM": 256 };
export async function decryptJwe(compact, encKeySecret) {
  const parts = String(compact).trim().split(".");
  if (parts.length !== 5) throw new Error("not_encrypted");
  const [h, ek, iv, ct, tag] = parts, header = unjson64(h);
  const kw = /^ECDH-ES\+A(128|192|256)KW$/.exec(header.alg || "");
  if (!kw || !CEK_BITS[header.enc] || !header.epk) throw new Error("unsupported_encryption");
  const mine = readJwk(encKeySecret);
  if (header.kid && mine.kid && header.kid !== mine.kid) throw new Error("encrypted_for_another_key");
  const priv = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: mine.x, y: mine.y, d: mine.d }, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const epk = await crypto.subtle.importKey("jwk", { kty: "EC", crv: header.epk.crv, x: header.epk.x, y: header.epk.y }, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const z = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: epk }, priv, 256));
  const kek = await crypto.subtle.importKey("raw", await concatKdf(z, header.alg, Number(kw[1]), header.apu, header.apv), "AES-KW", false, ["unwrapKey"]);
  const cekKey = await crypto.subtle.unwrapKey("raw", fromB64u(ek), kek, "AES-KW", { name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
  const cek = new Uint8Array(await crypto.subtle.exportKey("raw", cekKey));
  if (cek.length * 8 !== CEK_BITS[header.enc]) throw new Error("bad_key_length");
  const aad = enc.encode(h);
  if (header.enc.endsWith("GCM")) {
    const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64u(iv), additionalData: aad, tagLength: 128 }, key, concat(fromB64u(ct), fromB64u(tag))));
  }
  // AES-CBC with HMAC (RFC 7518 section 5.2): first half of the key checks, second half decrypts
  const half = cek.length / 2, hash = half === 32 ? "SHA-512" : "SHA-256";
  const macKey = await crypto.subtle.importKey("raw", cek.slice(0, half), { name: "HMAC", hash }, false, ["sign"]);
  const al = new Uint8Array(8); new DataView(al.buffer).setUint32(4, aad.length * 8);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, concat(aad, fromB64u(iv), fromB64u(ct), al))).slice(0, half);
  const given = fromB64u(tag);
  if (given.length !== half || mac.reduce((diff, b, i) => diff | (b ^ given[i]), 0) !== 0) throw new Error("tampered");
  const key = await crypto.subtle.importKey("raw", cek.slice(half), "AES-CBC", false, ["decrypt"]);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: fromB64u(iv) }, key, fromB64u(ct)));
}
// Opens an encrypted, signed answer from Singpass and checks who it's from and who it's for
async function openSingpassToken(compact, env, cfg, op) {
  const jws = dec.decode(await decryptJwe(compact, env.AUTH_ENC_KEY)).trim();
  const [h, p, s] = jws.split(".");
  if (!h || !p || !s) throw new Error("not_signed");
  const header = unjson64(h);
  if (header.alg !== "ES256") throw new Error("unexpected_signature_alg");
  const key = await singpassKey(op.jwks_uri, header.kid);
  if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64u(s), enc.encode(h + "." + p)))) throw new Error("bad_signature");
  const claims = unjson64(p);
  if (claims.iss !== cfg.issuer) throw new Error("wrong_issuer");
  if (!(Array.isArray(claims.aud) ? claims.aud.includes(cfg.clientId) : claims.aud === cfg.clientId)) throw new Error("wrong_audience");
  if (claims.exp && claims.exp < now() - 60) throw new Error("expired_token");
  return claims;
}

// ---------- The sign-in cookie (encrypted, so nobody can read or change it) ----------
async function seal(env, data) {
  const { cookie } = await sessionKeys(env), iv = crypto.getRandomValues(new Uint8Array(12));
  return b64u(iv) + "." + b64u(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cookie, enc.encode(JSON.stringify(data))));
}
async function unseal(env, value) {
  try {
    const [iv, ct] = String(value || "").split(".");
    const { cookie } = await sessionKeys(env);
    const data = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64u(iv) }, cookie, fromB64u(ct))));
    return now() - data.at <= SESSION_SECONDS ? data : null;
  } catch (e) { return null; }
}
const readCookie = (request, name) => {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
};
const cookieHeader = (value, maxAge) => `${COOKIE}=${value}; Path=/auth; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

// ---------- Tickets: what the app gets back, signed by this server ----------
export async function makeTicket(env, data) {
  const { ticket } = await sessionKeys(env), iat = now();
  const input = json64({ alg: "HS256", typ: "JWT" }) + "." + json64({ ...data, iat, exp: iat + TICKET_SECONDS });
  return input + "." + b64u(await crypto.subtle.sign("HMAC", ticket, enc.encode(input)));
}
// For the server's own later use (e.g. creating the account): returns the ticket's contents, or null if fake or old
export async function readTicket(env, value) {
  try {
    const [h, p, s] = String(value).split(".");
    const { ticket } = await sessionKeys(env);
    if (!(await crypto.subtle.verify("HMAC", ticket, fromB64u(s), enc.encode(h + "." + p)))) return null;
    const data = unjson64(p);
    return data.exp > now() ? data : null;
  } catch (e) { return null; }
}

// ---------- Ages, in Singapore time ----------
export function ageOn(dob, today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob || ""));
  if (!m) return null;
  const [ty, tm, td] = today.split("-").map(Number);
  return ty - Number(m[1]) - (tm < Number(m[2]) || (tm === Number(m[2]) && td < Number(m[3])) ? 1 : 0);
}

// ---------- Where people may be sent back to: only Carriage's own site ----------
export function safeReturn(value, env) {
  const allowed = String(env.ALLOWED_ORIGIN || "").split(/[\s,]+/).filter(o => o && o !== "*").concat(DEFAULT_SITE);
  let u;
  try { u = new URL(value || DEFAULT_SITE + "/new-user"); } catch (e) { return null; }
  const ok = u.protocol === "https:" && allowed.some(o => { try { const a = new URL(o); return u.host === a.host || u.host.endsWith("." + a.host); } catch (e) { return false; } });
  if (!ok) return null;
  u.hash = "";
  return u.href;
}

const page = (title, text, status = 200, extraHeaders = {}) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Carriage</title><body style="font:17px/1.5 -apple-system,system-ui,sans-serif;background:#faf6ee;color:#2b2a26;padding:40px 20px;text-align:center">
<h1 style="font-size:26px">${title}</h1><p>${text}</p><p><a href="${DEFAULT_SITE}/new-user" style="color:#2f6b4f">Back to Carriage</a></p>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...extraHeaders } });
const redirect = (location, extraHeaders = {}) => new Response(null, { status: 302, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer", ...extraHeaders } });
// Short reason codes only (never Singpass's own wording), so they're safe to pass along
const reasonCode = e => String(e && e.message || e).toLowerCase().replace(/[^a-z0-9_:]/g, "_").slice(0, 60);

// ---------- GET /auth/start ----------
export async function authStart(request, env) {
  const url = new URL(request.url);
  const ret = safeReturn(url.searchParams.get("return"), env);
  if (!ret) return page("Can't start sign-in", "This sign-in link doesn't come from Carriage.", 400);
  const back = (reason, why) => redirect(`${ret}#singpass-error=${reason}${why ? "&why=" + reasonCode(why) : ""}`);
  const missing = missingSecrets(env);
  if (missing.length) return back("unavailable", "missing_" + missing.join("_").toLowerCase());
  try {
    const cfg = settings(env), op = await discovery(cfg.issuer);
    const state = random(32), nonce = random(32), verifier = random(32), dpop = await newDpopKey();
    const redirectUri = new URL("/auth/callback", request.url).href;
    const res = await withDpop(op.pushed_authorization_request_endpoint, dpop, async () => ({
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        response_type: "code", client_id: cfg.clientId, redirect_uri: redirectUri, scope: SCOPES, state, nonce,
        code_challenge: b64u(await sha256(verifier)), code_challenge_method: "S256",
        client_assertion_type: JWT_BEARER, client_assertion: await clientAssertion(env, cfg),
      }).toString(),
    }));
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.request_uri) {
      console.log(JSON.stringify({ singpass: "par_failed", status: res.status, error: body.error, description: body.error_description }));
      return back("unavailable", `par_${res.status}_${body.error || ""}`);
    }
    const sealed = await seal(env, { state, nonce, verifier, dpop, ret, redirectUri, at: now() });
    return redirect(op.authorization_endpoint + "?" + new URLSearchParams({ client_id: cfg.clientId, request_uri: body.request_uri }),
      { "set-cookie": cookieHeader(sealed, SESSION_SECONDS) });
  } catch (e) {
    console.log(JSON.stringify({ singpass: "start_failed", error: String(e && e.message || e) }));
    return back("unavailable", e);
  }
}

// ---------- GET /auth/callback ----------
export async function authCallback(request, env) {
  const url = new URL(request.url), q = url.searchParams;
  const clear = { "set-cookie": cookieHeader("", 0) };
  const session = missingSecrets(env).length ? null : await unseal(env, readCookie(request, COOKIE));
  if (!session) return page("Sign-in timed out", "This Singpass sign-in has expired or was opened in a different browser. Go back to Carriage and tap the Singpass button again.", 400, clear);
  const back = (fragment, why) => redirect(`${session.ret}#${fragment}${why ? "&why=" + reasonCode(why) : ""}`, clear);
  const cfg = settings(env);
  if (q.get("state") !== session.state) return back("singpass-error=failed", "state_mismatch");
  if (q.has("iss") && q.get("iss") !== cfg.issuer) return back("singpass-error=failed", "issuer_mismatch");
  if (q.has("error")) return back(`singpass-error=${q.get("error") === "access_denied" ? "cancelled" : "failed"}`, "singpass_" + q.get("error"));
  const code = q.get("code");
  if (!code) return back("singpass-error=failed", "no_code");
  try {
    const op = await discovery(cfg.issuer);
    // Swap the code for tokens
    const tokenRes = await withDpop(op.token_endpoint, session.dpop, async () => ({
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code, redirect_uri: session.redirectUri, code_verifier: session.verifier,
        client_assertion_type: JWT_BEARER, client_assertion: await clientAssertion(env, cfg),
      }).toString(),
    }));
    const tokens = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokens.id_token || !tokens.access_token) {
      console.log(JSON.stringify({ singpass: "token_failed", status: tokenRes.status, error: tokens.error, description: tokens.error_description }));
      return back("singpass-error=failed", `token_${tokenRes.status}_${tokens.error || ""}`);
    }
    const id = await openSingpassToken(tokens.id_token, env, cfg, op);
    if (id.nonce !== session.nonce) return back("singpass-error=failed", "nonce_mismatch");
    // Ask for the name and date of birth
    const infoRes = await withDpop(op.userinfo_endpoint, session.dpop, async () => ({
      method: "GET", headers: { authorization: "DPoP " + tokens.access_token },
    }), { ath: b64u(await sha256(tokens.access_token)) });
    const infoText = await infoRes.text();
    if (!infoRes.ok) {
      let err = {}; try { err = JSON.parse(infoText); } catch (e) {}
      console.log(JSON.stringify({ singpass: "userinfo_failed", status: infoRes.status, error: err.error, description: err.error_description }));
      return back("singpass-error=failed", `userinfo_${infoRes.status}_${err.error || ""}`);
    }
    const info = await openSingpassToken(infoText, env, cfg, op);
    if (info.sub !== id.sub) return back("singpass-error=failed", "subject_mismatch");
    const person = info.person_info || {};
    const name = String((person.name && person.name.value) || (id.sub_attributes && id.sub_attributes.name) || "").trim();
    const dob = person.dob && person.dob.value, age = ageOn(dob);
    if (age === null) return back("singpass-error=failed", "no_date_of_birth");
    if (age < AGE_MIN || age > AGE_MAX) return back("singpass-error=age");     // nothing about them is passed on
    const ticket = await makeTicket(env, { sub: id.sub, name, dob, age, src: cfg.issuer === STAGING_ISSUER ? "singpass-staging" : "singpass" });
    return back("singpass=" + ticket);
  } catch (e) {
    console.log(JSON.stringify({ singpass: "callback_failed", error: String(e && e.message || e) }));
    return back("singpass-error=failed", e);
  }
}

// For /check: is everything in place? (never shows a secret)
export async function signInStatus(env) {
  const missing = missingSecrets(env);
  if (missing.length) return `not ready: add ${missing.join(" and ")} as secrets`;
  const cfg = settings(env);
  try { await discovery(cfg.issuer); }
  catch (e) { return `can't reach Singpass (${reasonCode(e)})`; }
  return `ready: ${cfg.issuer === STAGING_ISSUER ? "staging" : "production"}, app ${cfg.clientId.slice(0, 6)}…`;
}
