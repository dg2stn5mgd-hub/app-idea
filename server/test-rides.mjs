// Checks for ride plans and messages (server/accounts.js), with a stand-in database. Run by server/test.mjs.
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
async function person(name) {
  const ticket = await makeTicket(env, { sub: `rider-${++n}`, name: name.toUpperCase(), dob: bornYearsAgo(17), age: 17, src: "singpass-staging" });
  const r = await call("POST", "/api/account", { body: {
    ticket, profile: { name, school: "Nanyang JC" }, interests: [], prefs: { minAge: 16, maxAge: 18, window: 10 },
    commute: { time: "07:40", via: "mrt", days: ["Mon", "Tue", "Wed", "Thu", "Fri"], board: "a", alight: "b", legs: [te(26, 22, 460)] } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { token: r.body.token, id: r.body.me.id, name };
}
const as = who => ({ get: path => call("GET", path, { token: who.token }), post: (path, body) => call("POST", path, { token: who.token, body }) });
const plan = { line: "TE", start: "Marine Terrace", end: "Tanjong Rhu", at: 462, car: 3, seat: "" };
const ridesOf = async who => (await as(who).get("/api/rides")).body.rides;

const A = await person("Wei Ting"), B = await person("Bea"), C = await person("Cal");
await as(A).post("/api/waves", { to: B.id });
await as(B).post("/api/waves", { to: A.id });

// --- Only with a match, on a day in the next two weeks, saying how to spot you ---
{
  assert.equal((await call("GET", "/api/rides")).status, 401);
  let r = await as(A).post("/api/rides", { to: C.id, day: sgDay(1), plan, spot: "Red bag" });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "not_matched");
  for (const day of [sgDay(-1), sgDay(15), "tomorrow"]) {
    r = await as(A).post("/api/rides", { to: B.id, day, plan, spot: "Red bag" });
    assert.equal(r.status, 400, day);
  }
  r = await as(A).post("/api/rides", { to: B.id, day: sgDay(1), plan, spot: "" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /spot/);
  r = await as(A).post("/api/rides", { to: B.id, day: sgDay(1), plan: { ...plan, car: 40 }, spot: "Red bag" });
  assert.equal(r.status, 400);
}

// --- A plans, B sees the plan with A's answers ---
let rideId;
{
  const r = await as(A).post("/api/rides", { to: B.id, day: sgDay(1), plan, spot: "Red bag", answers: { "Song on repeat?": "Golden Hour", "Empty?": "  " } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [mine] = r.body.rides;
  rideId = mine.id;
  assert.deepEqual({ ...mine, id: undefined }, { id: undefined, with: B.id, planner: true, day: sgDay(1), plan, status: "planned", cancelledBy: null,
    mine: { spot: "Red bag", answers: { "Song on repeat?": "Golden Hour" } }, theirs: null,
    met: { me: false, them: false }, feedback: null, outcome: null });
  const [theirs] = await ridesOf(B);
  assert.equal(theirs.id, rideId);
  assert.equal(theirs.planner, false);
  assert.equal(theirs.with, A.id);
  assert.deepEqual(theirs.theirs, { spot: "Red bag", answers: { "Song on repeat?": "Golden Hour" } });
  assert.equal(theirs.mine, null);
  // One plan at a time between two people
  for (const [who, to] of [[A, B], [B, A]]) {
    const again = await as(who).post("/api/rides", { to: to.id, day: sgDay(2), plan, spot: "x" });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "ride_exists");
  }
}

// --- Quick messages only, and only with a ride planned ---
let firstMsg;
{
  let r = await as(B).post("/api/messages", { to: A.id, text: "See you soon!" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  firstMsg = r.body.message.id;
  assert.equal(r.body.message.text, "See you soon!");
  r = await as(A).post("/api/messages", { to: B.id, text: "hey what's your insta" });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "quick_only");
  r = await as(C).post("/api/messages", { to: A.id, text: "See you soon!" });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "no_chat");
  r = await as(A).post("/api/messages", { to: B.id, text: "  " });
  assert.equal(r.status, 400);
  const got = (await as(A).get("/api/messages")).body.messages;
  assert.deepEqual(got.map(m => [m.mine, m.with, m.text]), [[false, B.id, "See you soon!"]]);
  await as(A).post("/api/messages", { to: B.id, text: "I'm on the train" });
  const after = (await as(B).get("/api/messages?after=" + firstMsg)).body.messages;
  assert.deepEqual(after.map(m => [m.mine, m.with, m.text]), [[false, A.id, "I'm on the train"]], "only the newer one");
  assert.equal((await as(C).get("/api/messages")).body.messages.length, 0, "nobody else sees them");
}

// --- B accepts with their own answers: booked for both ---
{
  let r = await as(A).post("/api/rides/accept", { id: rideId, spot: "x" });
  assert.equal(r.status, 403, "the planner can't accept their own plan");
  r = await as(B).post("/api/rides/accept", { id: rideId, spot: "" });
  assert.equal(r.status, 400);
  r = await as(B).post("/api/rides/accept", { id: rideId, spot: "Blue cap, by the door", answers: { "Song on repeat?": "Espresso" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.rides[0].status, "booked");
  const [a] = await ridesOf(A);
  assert.equal(a.status, "booked");
  assert.deepEqual(a.theirs, { spot: "Blue cap, by the door", answers: { "Song on repeat?": "Espresso" } });
  r = await as(B).post("/api/rides/accept", { id: rideId, spot: "x" });
  assert.equal(r.status, 409);
  r = await as(C).post("/api/rides/accept", { id: rideId, spot: "x" });
  assert.equal(r.status, 404, "other people can't see it");
}

// --- Cancelling: both see who cancelled, messages stop, and a new plan can be made ---
{
  const r = await as(A).post("/api/rides/cancel", { id: rideId });
  assert.equal(r.body.rides[0].status, "cancelled");
  assert.equal(r.body.rides[0].cancelledBy, "me");
  assert.equal((await ridesOf(B))[0].cancelledBy, "them");
  assert.equal((await as(B).post("/api/messages", { to: A.id, text: "I'm here" })).body.code, "no_chat");
  const again = await as(B).post("/api/rides", { to: A.id, day: sgDay(3), plan, spot: "Blue cap" });
  assert.equal(again.status, 200);
  assert.equal((await ridesOf(A)).length, 2);
}

// --- A ride two days ago is over: no more messages; a week later it's not listed ---
{
  const id = (await ridesOf(A)).find(r => r.status === "planned").id;
  DB.raw.prepare("UPDATE rides SET day = ? WHERE id = ?").run(sgDay(-2), id);
  assert.equal((await as(A).post("/api/messages", { to: B.id, text: "I'm here" })).body.code, "no_chat");
  DB.raw.prepare("UPDATE rides SET day = ? WHERE id = ?").run(sgDay(-8), id);
  assert.equal((await ridesOf(A)).some(r => r.id === id), false);
}

// --- At most 60 messages an hour ---
{
  await as(A).post("/api/rides", { to: B.id, day: sgDay(1), plan, spot: "Red bag" });
  const ins = DB.raw.prepare("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (?, ?, ?, ?)");
  for (let k = 0; k < 60; k++) ins.run(B.id, A.id, "I'm here", Math.floor(Date.now() / 1000) - 60);
  const r = await as(B).post("/api/messages", { to: A.id, text: "I'm here" });
  assert.equal(r.status, 429);
  assert.equal(r.body.code, "too_many_messages");
}

// --- Deleting an account deletes its rides and messages ---
{
  await call("DELETE", "/api/me", { token: B.token });
  assert.deepEqual(await ridesOf(A), []);
  assert.deepEqual((await as(A).get("/api/messages")).body.messages, []);
}

console.log("All ride and message checks passed.");
