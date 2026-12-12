// Checks for waves (server/accounts.js), with a stand-in database. Run by server/test.mjs.
import assert from "node:assert/strict";
import worker from "./worker.js";
import { makeTicket, b64u } from "./singpass.js";
import { localD1 } from "./d1-local.mjs";

const HOST = "https://carriage-live.dg2stn5mgd.workers.dev";
const DB = localD1();
const env = { AUTH_SESSION_KEY: b64u(crypto.getRandomValues(new Uint8Array(32))), ALLOWED_ORIGIN: "https://carriage-eob.pages.dev", DB };
const DAY = 86400, now = () => Math.floor(Date.now() / 1000);

const bornYearsAgo = (years) => {
  const d = new Date(Date.now() + 8 * 3600e3 - 10 * 86400e3);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};
async function call(method, path, { body, token } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await worker.fetch(new Request(HOST + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const te = (from, to, start) => {
  const idx = [], times = [];
  for (let i = from, t = start; ; i += Math.sign(to - from), t += 2) { idx.push(i); times.push(t); if (i === to) break; }
  return { line: "TE", idx, times };
};
let n = 0;
async function person(name, legs = [te(26, 22, 460)]) {
  const ticket = await makeTicket(env, { sub: `waver-${++n}`, name: name.toUpperCase(), dob: bornYearsAgo(17), age: 17, src: "singpass-staging" });
  const r = await call("POST", "/api/account", { body: {
    ticket, profile: { name, school: "Nanyang JC" }, interests: [], prefs: { minAge: 16, maxAge: 18, window: 10 },
    commute: { time: "07:40", via: "mrt", days: ["Mon"], board: "a", alight: "b", legs } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { token: r.body.token, id: r.body.me.id, name };
}
const ids = list => list.map(w => w.id);
const listOf = async who => (await call("GET", "/api/waves", { token: who.token })).body;
const send = (who, to) => call("POST", "/api/waves", { token: who.token, body: { to: to.id } });
const age = (from, to, days) => DB.raw.prepare("UPDATE waves SET created_at = ? WHERE from_id = ? AND to_id = ?").run(now() - days * DAY, from.id, to.id);

const A = await person("Wei Ting"), B = await person("Bea"), D = await person("Dee"), E = await person("Eli"), F = await person("Fay");
const C = await person("Cal", [te(22, 26, 460)]);     // rides the other way: not on A's train

// --- Signed out, or not saying who ---
{
  assert.equal((await call("GET", "/api/waves")).status, 401);
  const r = await call("POST", "/api/waves", { token: A.token, body: { to: "x" } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "invalid");
}

// --- Only people on your train ---
{
  const r = await send(A, C);
  assert.equal(r.status, 404);
  assert.equal(r.body.code, "not_rider");
  assert.deepEqual(await listOf(C), { sent: [], incoming: [], matched: [] });
}

// --- A waves at B, B waves back: a match for both ---
{
  let r = await send(A, B);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "sent");
  assert.deepEqual(ids(r.body.sent), [B.id]);
  assert.ok(Math.abs(r.body.sent[0].at - now()) < 5);
  assert.deepEqual(ids((await listOf(B)).incoming), [A.id]);
  r = await send(B, A);
  assert.equal(r.body.status, "matched");
  assert.deepEqual(ids(r.body.matched), [A.id]);
  assert.deepEqual(await listOf(A).then(w => [ids(w.sent), ids(w.incoming), ids(w.matched)]), [[], [], [B.id]]);
  assert.equal((await send(A, B)).body.status, "matched", "waving again changes nothing");
  // A match stays, even weeks later
  age(A, B, 20); age(B, A, 19);
  assert.deepEqual(ids((await listOf(A)).matched), [B.id]);
}

// --- "Not now" is private, and taking back and waving again can't undo it ---
{
  await send(D, A);
  assert.deepEqual(ids((await listOf(A)).incoming), [D.id]);
  const r = await call("POST", "/api/waves/not-now", { token: A.token, body: { from: D.id } });
  assert.equal(r.status, 200);
  assert.deepEqual(ids(r.body.incoming), [], "A doesn't see it any more");
  assert.deepEqual(ids((await listOf(D)).sent), [A.id], "D is never told");
  await call("POST", "/api/waves/take-back", { token: D.token, body: { to: A.id } });
  assert.deepEqual(ids((await listOf(D)).sent), []);
  await send(D, A);
  assert.deepEqual(ids((await listOf(A)).incoming), [], "still hidden");
  // A week later the wave has ended for both; waving again then starts fresh
  age(D, A, 8);
  assert.deepEqual(await listOf(D).then(w => ids(w.sent)), [], "an unanswered wave ends after 7 days");
  await send(D, A);
  assert.deepEqual(ids((await listOf(A)).incoming), [D.id]);
  // A can still change their mind and wave back
  assert.equal((await send(A, D)).body.status, "matched");
}

// --- Taking a wave back ---
{
  await send(E, A);
  assert.deepEqual(ids((await listOf(A)).incoming), [E.id]);
  const r = await call("POST", "/api/waves/take-back", { token: E.token, body: { to: A.id } });
  assert.deepEqual(ids(r.body.sent), []);
  assert.deepEqual(ids((await listOf(A)).incoming), []);
}

// --- Two waves more than a week apart aren't a match ---
{
  await send(F, A); age(F, A, 10);
  assert.equal((await send(A, F)).body.status, "sent");
  assert.deepEqual(ids((await listOf(F)).incoming), [A.id]);
  assert.equal((await send(F, A)).body.status, "matched", "but waving back now is");
}

// --- At most 30 waves a day ---
{
  const ins = DB.raw.prepare("INSERT INTO waves (from_id, to_id, created_at) VALUES (?, ?, ?)");
  const user = DB.raw.prepare("INSERT INTO users (id, sub, src, legal_name, dob, first_name, created_at, updated_at) VALUES (?, ?, 'singpass-staging', 'X', '2009-01-01', 'X', 0, 0)");
  for (let k = 0; k < 30; k++) { user.run("someone-" + k, "sub-someone-" + k); ins.run(E.id, "someone-" + k, now() - 60); }
  const r = await send(E, B);
  assert.equal(r.status, 429);
  assert.equal(r.body.code, "too_many_waves");
}

// --- Deleting an account takes its waves with it ---
{
  await call("DELETE", "/api/me", { token: B.token });
  assert.deepEqual(ids((await listOf(A)).matched).includes(B.id), false);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM waves WHERE from_id = ? OR to_id = ?").get(B.id, B.id).n, 0);
}

console.log("All wave checks passed.");
