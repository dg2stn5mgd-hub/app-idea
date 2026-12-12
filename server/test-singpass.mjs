// Checks for signing in with Singpass (server/singpass.js), with a pretend Singpass. Run by server/test.mjs.
// The pretend Singpass checks our signed requests and sends back encrypted, signed answers, the way the real one does.
import assert from "node:assert/strict";
import worker from "./worker.js";
import { readTicket, makeTicket, ageOn, safeReturn, decryptJwe, b64u, fromB64u } from "./singpass.js";

const enc = new TextEncoder(), dec = new TextDecoder();
const ISS = "https://stg-id.singpass.gov.sg/fapi", CLIENT = "wlWCJN3d7mtPT097UJni5GHJUgKOMeyw", AT = "access-token-123";
const HOST = "https://carriage-live.dg2stn5mgd.workers.dev", SITE = "https://carriage-eob.pages.dev/new-user";
const json64 = o => b64u(enc.encode(JSON.stringify(o))), unjson64 = s => JSON.parse(dec.decode(fromB64u(s)));
const sha = async s => b64u(await crypto.subtle.digest("SHA-256", typeof s === "string" ? enc.encode(s) : s));
const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const ec = (name, usages) => crypto.subtle.generateKey({ name, namedCurve: "P-256" }, true, usages);
const pub = ({ kty, crv, x, y }) => ({ kty, crv, x, y });

// Our keys (made like keys.html) and Singpass's pretend signing key
const asSecret = async (pair, kid) => JSON.stringify({ ...(await crypto.subtle.exportKey("jwk", pair.privateKey)), kid, key_ops: undefined, ext: undefined });
const env = {
  AUTH_SIG_KEY: await asSecret(await ec("ECDSA", ["sign", "verify"]), "sig-1"),
  AUTH_ENC_KEY: await asSecret(await ec("ECDH", ["deriveBits"]), "enc-1"),
  AUTH_SESSION_KEY: b64u(crypto.getRandomValues(new Uint8Array(32))),
  ALLOWED_ORIGIN: "https://carriage-eob.pages.dev",
};
const sp = await ec("ECDSA", ["sign", "verify"]);
const spJwk = { ...pub(await crypto.subtle.exportKey("jwk", sp.publicKey)), kid: "sp-1", use: "sig" };

// --- What the pretend Singpass does with JWTs ---
async function verifyES256(jwt, publicJwk) {
  const [h, p, s] = jwt.split(".");
  const key = await crypto.subtle.importKey("jwk", pub(publicJwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64u(s), enc.encode(h + "." + p)), "signature checks out");
  return { header: unjson64(h), claims: unjson64(p) };
}
async function signES256(header, claims, privateKey) {
  const input = json64(header) + "." + json64(claims);
  return input + "." + b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, enc.encode(input)));
}
// Encrypt to our public encryption key: ECDH-ES+A256KW with A256CBC-HS512 (ID token) or A256GCM (userinfo)
async function encryptFor(recipientJwk, kid, plaintext, encAlg) {
  const eph = await ec("ECDH", ["deriveBits"]), epk = pub(await crypto.subtle.exportKey("jwk", eph.publicKey));
  const them = await crypto.subtle.importKey("jwk", pub(recipientJwk), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const z = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: them }, eph.privateKey, 256));
  const header = { alg: "ECDH-ES+A256KW", enc: encAlg, kid, cty: "JWT", epk }, h = json64(header);
  const u32 = n => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]), lp = b => concat(u32(b.length), b);
  const kekBytes = fromB64u(await sha(concat(u32(1), z, lp(enc.encode(header.alg)), lp(new Uint8Array()), lp(new Uint8Array()), u32(256))));
  const kek = await crypto.subtle.importKey("raw", kekBytes, "AES-KW", false, ["wrapKey"]);
  const cek = crypto.getRandomValues(new Uint8Array(encAlg === "A256GCM" ? 32 : 64));
  const wrapped = await crypto.subtle.wrapKey("raw", await crypto.subtle.importKey("raw", cek, { name: "HMAC", hash: "SHA-256" }, true, ["sign"]), kek, "AES-KW");
  const aad = enc.encode(h), data = enc.encode(plaintext);
  if (encAlg === "A256GCM") {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const out = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]), data));
    return [h, b64u(wrapped), b64u(iv), b64u(out.slice(0, -16)), b64u(out.slice(-16))].join(".");
  }
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, await crypto.subtle.importKey("raw", cek.slice(32), "AES-CBC", false, ["encrypt"]), data));
  const al = new Uint8Array(8); new DataView(al.buffer).setUint32(4, aad.length * 8);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", cek.slice(0, 32), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]), concat(aad, iv, ct, al)));
  return [h, b64u(wrapped), b64u(iv), b64u(ct), b64u(mac.slice(0, 32))].join(".");
}
const ourEnc = JSON.parse(env.AUTH_ENC_KEY), ourSig = JSON.parse(env.AUTH_SIG_KEY);
const sealed = async (claims, encAlg, overrides = {}) => encryptFor(ourEnc, "enc-1",
  await signES256({ alg: "ES256", typ: "JWT", kid: "sp-1" }, { iss: ISS, aud: CLIENT, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600, ...claims, ...overrides }, sp.privateKey), encAlg);

// --- The pretend Singpass ---
let par, dob, idOverrides, parAnswer, calls;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
async function checkClientAssertion(form) {
  assert.equal(form.get("client_assertion_type"), "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
  const { header, claims } = await verifyES256(form.get("client_assertion"), ourSig);
  assert.deepEqual([header.alg, header.typ, header.kid], ["ES256", "JWT", "sig-1"]);
  assert.deepEqual([claims.iss, claims.sub, claims.aud], [CLIENT, CLIENT, ISS], "client assertion: iss and sub are the App ID, aud is Singpass's issuer");
  assert.ok(claims.exp - claims.iat <= 120 && claims.jti, "client assertion lasts at most 2 minutes and has a jti");
}
async function checkDpop(proof, htm, htu) {
  const header = unjson64(proof.split(".")[0]);
  assert.equal(header.typ, "dpop+jwt"); assert.ok(!header.jwk.d, "the DPoP proof never includes the private key");
  const { claims } = await verifyES256(proof, header.jwk);
  assert.equal(claims.htm, htm); assert.equal(claims.htu, htu);
  return { claims, jkt: header.jwk.x + header.jwk.y };
}
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); calls.push(url);
  if (url === ISS + "/.well-known/openid-configuration") return json({ issuer: ISS, authorization_endpoint: ISS + "/auth", token_endpoint: ISS + "/token", userinfo_endpoint: ISS + "/userinfo", pushed_authorization_request_endpoint: ISS + "/par", jwks_uri: "https://stg-id.singpass.gov.sg/.well-known/keys" });
  if (url === "https://stg-id.singpass.gov.sg/.well-known/keys") return json({ keys: [spJwk] });
  if (url === ISS + "/par") {
    const form = new URLSearchParams(opts.body);
    await checkClientAssertion(form);
    const { jkt } = await checkDpop(opts.headers.DPoP, "POST", ISS + "/par");
    assert.equal(form.get("scope"), "openid name dob", "asks only for name and date of birth");
    assert.equal(form.get("redirect_uri"), HOST + "/auth/callback");
    assert.equal(form.get("code_challenge_method"), "S256");
    par = { form, jkt };
    return parAnswer || json({ request_uri: "urn:ietf:params:oauth:request_uri:abc", expires_in: 60 }, 201);
  }
  if (url === ISS + "/token") {
    const form = new URLSearchParams(opts.body);
    await checkClientAssertion(form);
    const { jkt } = await checkDpop(opts.headers.DPoP, "POST", ISS + "/token");
    assert.equal(jkt, par.jkt, "token request uses the same DPoP key as the PAR");
    assert.equal(await sha(form.get("code_verifier")), par.form.get("code_challenge"), "PKCE verifier matches the challenge");
    assert.equal(form.get("code"), "the-code"); assert.equal(form.get("redirect_uri"), par.form.get("redirect_uri"));
    const id_token = await sealed({ sub: "user-uuid-1", nonce: par.form.get("nonce"), sub_attributes: { name: "TAN XIAO HUI" } }, "A256CBC-HS512", idOverrides);
    return json({ access_token: AT, id_token, token_type: "DPoP" });
  }
  if (url === ISS + "/userinfo") {
    assert.equal(opts.headers.authorization, "DPoP " + AT);
    const { claims, jkt } = await checkDpop(opts.headers.DPoP, "GET", ISS + "/userinfo");
    assert.equal(jkt, par.jkt); assert.equal(claims.ath, await sha(AT), "ath is the access token's hash");
    return new Response(await sealed({ sub: "user-uuid-1", person_info: { name: { value: "TAN XIAO HUI", source: "1", classification: "C" }, dob: { value: dob, source: "1", classification: "C" } } }, "A256GCM"), { status: 200 });
  }
  throw new Error("unexpected fetch " + url);
};

const yearsAgo = (y, days = 0) => { const d = new Date(Date.now() + 8 * 3600e3); d.setUTCFullYear(d.getUTCFullYear() - y); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); };
const get = (path, headers = {}) => worker.fetch(new Request(HOST + path, { headers }), env, {});
async function signIn({ birthday = yearsAgo(17, 30), callback } = {}) {
  dob = birthday; par = null; calls = [];
  const start = await get("/auth/start?return=" + encodeURIComponent(SITE + "#old-hash"));
  if (start.status !== 302 || !start.headers.get("set-cookie")) return { start };
  const cookie = start.headers.get("set-cookie").split(";")[0];
  const query = callback ? callback(par.form.get("state")) : `code=the-code&state=${encodeURIComponent(par.form.get("state"))}&iss=${encodeURIComponent(ISS)}`;
  const back = await get("/auth/callback?" + query, { cookie });
  return { start, cookie, back, location: back.headers.get("location") };
}

// A 17-year-old: sent to Singpass, then back to Carriage with a signed ticket
let r = await signIn();
assert.equal(r.start.status, 302);
const auth = new URL(r.start.headers.get("location"));
assert.equal(auth.origin + auth.pathname, ISS + "/auth");
assert.deepEqual([...auth.searchParams.keys()].sort(), ["client_id", "request_uri"], "the Singpass link carries only client_id and request_uri");
assert.match(r.start.headers.get("set-cookie"), /carriage_sp=.+; Path=\/auth; Max-Age=600; HttpOnly; Secure; SameSite=Lax/);
assert.ok(!r.start.headers.get("set-cookie").includes(par.form.get("state")), "the cookie is encrypted");
assert.match(r.location, /^https:\/\/carriage-eob\.pages\.dev\/new-user#singpass=[\w-]+\.[\w-]+\.[\w-]+$/);
assert.match(r.back.headers.get("set-cookie"), /Max-Age=0/, "the sign-in cookie is cleared afterwards");
const ticket = await readTicket(env, r.location.split("#singpass=")[1]);
assert.equal(ticket.name, "TAN XIAO HUI"); assert.equal(ticket.age, 17); assert.equal(ticket.sub, "user-uuid-1"); assert.equal(ticket.src, "singpass-staging");
// Change the signature's first character (the last one can carry unused bits, so changing it may change nothing)
const [th, tp, ts] = r.location.split("#singpass=")[1].split(".");
assert.equal(await readTicket(env, [th, tp, (ts[0] === "A" ? "B" : "A") + ts.slice(1)].join(".")), null, "a changed ticket is rejected");
assert.equal(await readTicket({ ...env, AUTH_SESSION_KEY: b64u(new Uint8Array(32)) }, r.location.split("#singpass=")[1]), null, "a ticket from another server is rejected");

// Ages: 16 and 18 are in; 15 and 19 get turned away with none of their details passed on
for (const [years, okay] of [[16, true], [18, true], [15, false], [19, false]]) {
  r = await signIn({ birthday: yearsAgo(years) });
  if (okay) assert.match(r.location, /#singpass=/, `${years} is allowed`);
  else assert.equal(r.location, SITE + "#singpass-error=age", `${years} is turned away`);
}
assert.equal(ageOn("2008-12-10", "2026-12-09"), 17); assert.equal(ageOn("2008-12-09", "2026-12-09"), 18); assert.equal(ageOn("not a date"), null);

// Things going wrong
r = await signIn({ callback: s => `error=access_denied&state=${encodeURIComponent(s)}&iss=${encodeURIComponent(ISS)}` });
assert.match(r.location, /#singpass-error=cancelled/, "pressing cancel on Singpass");
r = await signIn({ callback: () => `code=the-code&state=someone-elses-state&iss=${encodeURIComponent(ISS)}` });
assert.match(r.location, /#singpass-error=failed&why=state_mismatch/, "a callback from someone else's sign-in");
assert.ok(!calls.includes(ISS + "/token"), "...doesn't even reach the token request");
r = await signIn({ callback: s => `code=the-code&state=${encodeURIComponent(s)}&iss=${encodeURIComponent("https://evil.example/fapi")}` });
assert.match(r.location, /why=issuer_mismatch/);
idOverrides = { nonce: "replayed" }; r = await signIn(); idOverrides = null;
assert.match(r.location, /why=nonce_mismatch/, "an ID token from another sign-in");
idOverrides = { aud: "someone-else" }; r = await signIn(); idOverrides = null;
assert.match(r.location, /why=wrong_audience/);
idOverrides = { exp: Math.floor(Date.now() / 1000) - 3600 }; r = await signIn(); idOverrides = null;
assert.match(r.location, /why=expired_token/);
parAnswer = json({ error: "invalid_client", error_description: "<script>bad</script>" }, 401); r = await signIn(); parAnswer = null;
assert.equal(r.start.headers.get("location"), SITE + "#singpass-error=unavailable&why=par_401_invalid_client", "Singpass's own wording is never passed on");
let res = await get("/auth/callback?code=x&state=y");
assert.equal(res.status, 400); assert.match(await res.text(), /expired/, "no sign-in cookie: explains it timed out");
res = await get("/auth/start?return=" + encodeURIComponent("https://evil.example/steal"));
assert.equal(res.status, 400, "won't send people back to other websites");
res = await worker.fetch(new Request(HOST + "/auth/start?return=" + encodeURIComponent(SITE)), { ALLOWED_ORIGIN: env.ALLOWED_ORIGIN }, {});
assert.equal(res.headers.get("location"), SITE + "#singpass-error=unavailable&why=missing_auth_sig_key_auth_enc_key_auth_session_key");

// Where people may be sent back to
assert.equal(safeReturn("https://carriage-eob.pages.dev/new-user#x", env), "https://carriage-eob.pages.dev/new-user");
assert.equal(safeReturn("https://abc123.carriage-eob.pages.dev/", env), "https://abc123.carriage-eob.pages.dev/", "preview copies of the site are fine");
for (const bad of ["http://carriage-eob.pages.dev/", "https://carriage-eob.pages.dev.evil.example/", "javascript:alert(1)", "https://evilcarriage-eob.pages.dev/"]) assert.equal(safeReturn(bad, env), null, bad);

// Tampered encrypted answers are rejected
const good = await sealed({ sub: "x" }, "A256CBC-HS512");
const p = good.split("."); p[3] = p[3].replace(/^./, c => c === "A" ? "B" : "A");
await assert.rejects(decryptJwe(p.join("."), env.AUTH_ENC_KEY), "a changed ciphertext fails the check");
await assert.rejects(decryptJwe("a.b.c", env.AUTH_ENC_KEY), /not_encrypted/, "unencrypted answers aren't accepted");

// /check reports whether sign-in is ready, without showing secrets
res = await worker.fetch(new Request(HOST + "/check"), { ...env, LTA_ACCOUNT_KEY: "k" }, {});
const check = await res.json();
assert.equal(check.singpass, "ready: staging, app wlWCJN…");
assert.ok(!JSON.stringify(check).includes(JSON.parse(env.AUTH_SIG_KEY).d), "never shows a private key");
assert.ok(await makeTicket(env, { a: 1 }));

console.log("All Singpass sign-in checks passed.");
