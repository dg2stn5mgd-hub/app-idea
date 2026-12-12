// Checks for blocks and reports (server/accounts.js). Run by server/test.mjs.
import assert from "node:assert/strict";
import worker from "./worker.js";
import { makeTicket, b64u } from "./singpass.js";
import { localD1 } from "./d1-local.mjs";

const HOST = "https://carriage-live.dg2stn5mgd.workers.dev";
const DB = localD1();
const env = { AUTH_SESSION_KEY: b64u(crypto.getRandomValues(new Uint8Array(32))), ALLOWED_ORIGIN: "https://carriage-eob.pages.dev", DB };
const sgDay = (plus = 0) => new Date(Date.now() + 8 * 3600e3 + plus * 86400e3).toISOString().slice(0, 10);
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
async function person(name, src = "singpass-staging") {
  const ticket = await makeTicket(env, { sub: `safety-${++n}`, name: name.toUpperCase(), dob: bornYearsAgo(17), age: 17, src });
  const r = await call("POST", "/api/account", { body: {
    ticket, profile: { name, school: "Nanyang JC" }, interests: [], prefs: { minAge: 16, maxAge: 18, window: 10 },
    commute: { time: "07:40", via: "mrt", days: ["Mon", "Tue", "Wed", "Thu", "Fri"], board: "a", alight: "b", legs: [te(26, 22, 460)] } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { token: r.body.token, id: r.body.me.id, name };
}
const as = who => ({ get: path => call("GET", path, { token: who.token }), post: (path, body) => call("POST", path, { token: who.token, body }) });
const plan = { line: "TE", start: "Marine Terrace", end: "Tanjong Rhu", at: 462, car: 3, seat: "" };
const ridesOf = async who => (await as(who).get("/api/rides")).body.rides;
async function bookedRide(x, y, day = sgDay(1)) {
  await as(x).post("/api/waves", { to: y.id });
  await as(y).post("/api/waves", { to: x.id });
  const id = (await as(x).post("/api/rides", { to: y.id, day, plan, spot: "Red bag" })).body.rides.find(r => r.status === "planned").id;
  assert.equal((await as(y).post("/api/rides/accept", { id, spot: "Blue cap" })).status, 200);
  return id;
}

const A = await person("Wei Ting"), B = await person("Bea"), C = await person("Cal");
const ridersOf = async who => (await as(who).get("/api/riders")).body.riders.map(r => r.name).sort();
assert.deepEqual(await ridersOf(A), ["Bea", "Cal"]);
const rideId = await bookedRide(A, B);
await as(B).post("/api/messages", { to: A.id, text: "I'm on the train" });
await as(A).post("/api/messages", { to: B.id, text: "See you soon!" });
await as(C).post("/api/waves", { to: A.id });

// --- Only someone real, and not yourself ---
{
  assert.equal((await call("POST", "/api/blocks", { body: { to: B.id } })).status, 401);
  assert.equal((await as(A).post("/api/blocks", { to: A.id })).status, 404);
  assert.equal((await as(A).post("/api/blocks", { to: "nobody-like-this" })).status, 404);
  const other = await person("Zed", "singpass");
  assert.equal((await as(A).post("/api/blocks", { to: other.id })).status, 404, "test people can't reach real people");
}

// --- A report needs a reason; "Something else" needs details ---
{
  let r = await as(A).post("/api/reports", { about: B.id, reason: "Bad vibes" });
  assert.equal(r.status, 400);
  r = await as(A).post("/api/reports", { about: B.id, reason: "Something else", details: "" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /what happened/);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM reports").get().n, 0);
}

// --- Reporting B: saved with your last messages together, and B is blocked both ways ---
{
  const r = await as(A).post("/api/reports", { about: B.id, reason: "Made me uncomfortable", details: "Kept asking where I live" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { reported: true, blocked: true });
  const saved = DB.raw.prepare("SELECT * FROM reports").get();
  assert.equal(saved.from_name, "WEI TING (Wei Ting)");
  assert.equal(saved.about_name, "BEA (Bea)");
  assert.equal(saved.about_sub, "safety-2");
  assert.equal(saved.reason, "Made me uncomfortable");
  assert.equal(saved.details, "Kept asking where I live");
  assert.equal(saved.status, "open");
  assert.deepEqual(JSON.parse(saved.messages).map(m => [m.by, m.text]), [["reported", "I'm on the train"], ["reporter", "See you soon!"]]);
  // Neither sees the other any more, anywhere
  assert.deepEqual(await ridersOf(A), ["Cal"]);
  assert.deepEqual(await ridersOf(B), ["Cal"]);
  for (const [x, y] of [[A, B], [B, A]]) {
    assert.equal((await ridesOf(x)).some(r => r.with === y.id), false, "no rides");
    assert.equal((await as(x).get("/api/messages")).body.messages.some(m => m.with === y.id), false, "no messages");
    const w = (await as(x).get("/api/waves")).body;
    assert.equal([...w.sent, ...w.incoming, ...w.matched].some(v => v.id === y.id), false, "no waves");
    assert.equal((await as(x).post("/api/waves", { to: y.id })).status, 404, "can't wave");
    assert.equal((await as(x).post("/api/messages", { to: y.id, text: "I'm here" })).body.code, "no_chat");
  }
  assert.equal(DB.raw.prepare("SELECT status FROM rides WHERE id = ?").get(rideId).status, "cancelled", "the ride is off");
  assert.equal((await as(A).post("/api/rides", { to: B.id, day: sgDay(1), plan, spot: "Red bag" })).body.code, "not_matched");
}

// --- Blocking without reporting: C waved, A blocks C, and the wave is gone ---
{
  assert.equal((await as(A).get("/api/waves")).body.incoming.some(w => w.id === C.id), true);
  const r = await as(A).post("/api/blocks", { to: C.id });
  assert.deepEqual(r.body, { blocked: true });
  assert.equal((await as(A).get("/api/waves")).body.incoming.length, 0);
  assert.deepEqual(await ridersOf(C), ["Bea"], "C can't see A either");
  assert.equal((await as(A).post("/api/blocks", { to: C.id })).status, 200, "blocking twice is fine");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM reports").get().n, 1, "a block alone isn't a report");
}

// --- At most 10 reports a day ---
{
  const ins = DB.raw.prepare("INSERT INTO reports (from_id, from_sub, from_name, about_id, about_sub, about_name, reason, created_at) VALUES (?, 'x', 'x', 'y', 'y', 'y', 'Rude or mean', ?)");
  for (let k = 0; k < 9; k++) ins.run(C.id, Math.floor(Date.now() / 1000) - 60);
  const D = await person("Dev");
  assert.equal((await as(C).post("/api/reports", { about: D.id, reason: "Rude or mean" })).status, 200);
  const r = await as(C).post("/api/reports", { about: B.id, reason: "Rude or mean" });
  assert.equal(r.status, 429);
  assert.equal(r.body.code, "too_many_reports");
}

// --- Deleting an account removes its blocks but keeps reports (the safety record) ---
{
  assert.equal((await call("DELETE", "/api/me", { token: B.token })).status, 200);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM blocks WHERE from_id = ? OR to_id = ?").get(B.id, B.id).n, 0);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM reports WHERE about_id = ?").get(B.id).n, 1);
  assert.equal((await call("DELETE", "/api/me", { token: A.token })).status, 200, "the reporter can delete their account too");
}

console.log("All block and report checks passed.");
