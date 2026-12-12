// Checks for after the ride: "We've met", private feedback, friends and free chat (server/accounts.js). Run by server/test.mjs.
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
  const ticket = await makeTicket(env, { sub: `after-${++n}`, name: name.toUpperCase(), dob: bornYearsAgo(17), age: 17, src });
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
const great = { rate: "great", again: "yes", share: "yes", ctype: "Telegram", handle: "@weiting" };

const A = await person("Wei Ting"), B = await person("Bea"), C = await person("Cal");
const rideId = await bookedRide(A, B);

// --- Only for a booked ride of yours; not before it's accepted ---
{
  assert.equal((await call("POST", "/api/rides/feedback", { body: { id: rideId, ...great } })).status, 401);
  assert.equal((await as(C).post("/api/rides/feedback", { id: rideId, ...great })).status, 404, "not C's ride");
  await as(A).post("/api/waves", { to: C.id });
  await as(C).post("/api/waves", { to: A.id });
  const planned = (await as(A).post("/api/rides", { to: C.id, day: sgDay(2), plan, spot: "Red bag" })).body.rides.find(r => r.with === C.id).id;
  const r = await as(A).post("/api/rides/feedback", { id: planned, ...great });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "ride_planned");
  await as(A).post("/api/rides/cancel", { id: planned });
}

// --- Bad answers are turned away; sharing needs a contact ---
{
  let r = await as(A).post("/api/rides/feedback", { id: rideId, rate: "amazing" });
  assert.equal(r.status, 400);
  r = await as(A).post("/api/rides/feedback", { id: rideId, ...great, handle: "" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Telegram/);
}

// --- "We've met" is seen by both ---
{
  const r = await as(A).post("/api/rides/met", { id: rideId });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.rides.find(x => x.id === rideId).met, { me: true, them: false });
  assert.deepEqual((await ridesOf(B)).find(x => x.id === rideId).met, { me: false, them: true });
}

// --- Feedback is private: B learns nothing until both have answered ---
{
  const r = await as(A).post("/api/rides/feedback", { id: rideId, ...great });
  assert.equal(r.status, 200);
  const mine = r.body.rides.find(x => x.id === rideId);
  assert.deepEqual(mine.feedback, great);
  assert.equal(mine.outcome, null, "waiting for B");
  assert.deepEqual(mine.met, { me: true, them: false }, "saying how it went keeps 'we've met'");
  const b = (await ridesOf(B)).find(x => x.id === rideId);
  assert.equal(b.feedback, null);
  assert.equal(b.outcome, null);
  assert.equal(JSON.stringify(b).includes("weiting"), false, "A's contact isn't shown yet");
  assert.equal(JSON.stringify(b).includes("great"), false, "nor A's rating");
  assert.equal((await as(A).post("/api/messages", { to: B.id, text: "hey!" })).body.code, "quick_only");
}

// --- Both said yes: friends, contacts swapped, free chat ---
{
  const r = await as(B).post("/api/rides/feedback", { id: rideId, rate: "okay", again: "yes", share: "yes", ctype: "Instagram", handle: "bea.k" });
  const b = r.body.rides.find(x => x.id === rideId);
  assert.deepEqual(b.outcome, { again: true, friends: true, contact: { type: "Telegram", handle: "@weiting" } });
  const a = (await ridesOf(A)).find(x => x.id === rideId);
  assert.deepEqual(a.outcome, { again: true, friends: true, contact: { type: "Instagram", handle: "bea.k" } });
  assert.equal(JSON.stringify(a).includes("okay"), false, "B's rating stays private");
  const m = await as(A).post("/api/messages", { to: B.id, text: "That was fun! Same train tomorrow?" });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal((await as(B).post("/api/messages", { to: A.id, text: "yes!!" })).status, 200);
  assert.equal((await as(A).post("/api/messages", { to: B.id, text: "x".repeat(301) })).status, 400);
}

// --- A booked ride stays listed after a week, for "People you've met", with who it was with ---
{
  const r = await as(A).get("/api/rides");
  assert.deepEqual(r.body.people[B.id], { name: "Bea", age: 17, bio: "", interests: [], og: null });
  DB.raw.prepare("UPDATE rides SET day = ? WHERE id = ?").run(sgDay(-30), rideId);
  assert.equal((await ridesOf(A)).some(x => x.id === rideId), true);
  assert.equal((await as(A).post("/api/messages", { to: B.id, text: "still friends" })).status, 200);
}

// --- Only one said yes: nobody learns who said no ---
{
  const D = await person("Dev"), E = await person("Ema");
  const id = await bookedRide(D, E);
  await as(D).post("/api/rides/feedback", { id, ...great });
  await as(E).post("/api/rides/feedback", { id, rate: "okay", again: "yes", share: "no", handle: "secret" });
  const d = (await ridesOf(D)).find(x => x.id === id), e = (await ridesOf(E)).find(x => x.id === id);
  assert.deepEqual(d.outcome, { again: true, friends: false, contact: null });
  assert.deepEqual(e.outcome, { again: true, friends: false, contact: null });
  assert.equal(e.feedback.handle, "", "a contact you didn't share isn't kept");
  assert.equal(JSON.stringify(e).includes("weiting"), false);
  assert.equal((await as(D).post("/api/messages", { to: E.id, text: "see you Thursday" })).status, 200, "riding again: free chat");
}

// --- A no-show: no second ride, no contacts, no free chat ---
{
  const F = await person("Fay"), G = await person("Gus");
  const id = await bookedRide(F, G);
  await as(F).post("/api/rides/feedback", { id, rate: "noshow", again: "yes", share: "yes", handle: "@fay" });
  await as(G).post("/api/rides/feedback", { id, ...great });
  const f = (await ridesOf(F)).find(x => x.id === id);
  assert.deepEqual(f.feedback, { rate: "noshow", again: "no", share: "no", ctype: "", handle: "" });
  assert.deepEqual(f.outcome, { again: false, friends: false, contact: null });
  assert.equal((await as(G).post("/api/messages", { to: F.id, text: "where were you" })).body.code, "quick_only");
  DB.raw.prepare("UPDATE rides SET day = ? WHERE id = ?").run(sgDay(-2), id);
  assert.equal((await as(G).post("/api/messages", { to: F.id, text: "I'm here" })).body.code, "no_chat", "once the ride is over, chat ends");
}

// --- Real (not test) accounts can only answer once the ride day has come ---
{
  const H = await person("Hana", "singpass"), I = await person("Ian", "singpass");
  const id = await bookedRide(H, I, sgDay(2));
  let r = await as(H).post("/api/rides/feedback", { id, ...great });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "ride_later");
  assert.equal((await as(H).post("/api/rides/met", { id })).body.code, "ride_later");
  DB.raw.prepare("UPDATE rides SET day = ? WHERE id = ?").run(sgDay(0), id);
  r = await as(H).post("/api/rides/feedback", { id, ...great });
  assert.equal(r.status, 200);
}

// --- One call for everything the app checks every few seconds ---
{
  assert.equal((await call("GET", "/api/sync")).status, 401);
  const all = (await as(A).get("/api/sync")).body, msgs = (await as(A).get("/api/messages")).body.messages;
  assert.deepEqual(Object.keys(all).sort(), ["incoming", "matched", "messages", "people", "rides", "sent"]);
  assert.deepEqual(all.rides, await ridesOf(A));
  assert.deepEqual(all.messages, msgs);
  assert.equal(all.matched.some(w => w.id === B.id), true);
  const last = msgs[msgs.length - 1].id;
  assert.deepEqual((await as(A).get("/api/sync?after=" + last)).body.messages, [], "only messages after the last one you have");
}

console.log("All after-ride checks passed.");
