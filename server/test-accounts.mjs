// Checks for accounts in the database (server/accounts.js), with a stand-in database. Run by server/test.mjs.
import assert from "node:assert/strict";
import worker from "./worker.js";
import { makeTicket, b64u } from "./singpass.js";
import { databaseStatus } from "./accounts.js";
import { localD1 } from "./d1-local.mjs";

const HOST = "https://carriage-live.dg2stn5mgd.workers.dev";
const DB = localD1();
const env = { AUTH_SESSION_KEY: b64u(crypto.getRandomValues(new Uint8Array(32))), ALLOWED_ORIGIN: "https://carriage-eob.pages.dev", DB };

// A date of birth that makes someone this many years old today (Singapore time), give or take a few days
const bornYearsAgo = (years, extraDays = 10) => {
  const d = new Date(Date.now() + 8 * 3600e3 - extraDays * 86400e3);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};
const ticketFor = (sub, years, extra = {}) => makeTicket(env, { sub, name: "WEI TING LEE", dob: bornYearsAgo(years), age: years, src: "singpass-staging", ...extra });

async function call(method, path, { body, token, raw, envUsed = env } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await worker.fetch(new Request(HOST + path, { method, headers, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body) }), envUsed);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

const signup = {
  profile: { name: "Wei Ting", gender: "Female", school: "Nanyang JC", schoolType: "Junior college", bio: "Sleeps on the train", phone: "91234567", otp: "123456" },
  interests: ["Music", "Anime", "Gaming", "Music"],
  prefs: { minAge: 16, maxAge: 18, window: 10 },
  commute: { time: "07:40", via: "mrt", days: ["Fri", "Mon"], board: "Marine Terrace", alight: "Tanjong Rhu",
    legs: [{ line: "TE", idx: [26, 25, 24, 23, 22], times: [460, 462, 464, 466, 468] }],
    from: "L:1.30395,103.91380|Home|Blk 55 Marine Terrace" },
};

// --- No database connected ---
{
  const r = await call("GET", "/api/me", { envUsed: { ...env, DB: undefined } });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "no_database");
  assert.match(await databaseStatus({}), /not connected/);
}

// --- Browsers ask first before sending a sign-in token: the server says yes, for the app's own site only ---
{
  const res = await worker.fetch(new Request(HOST + "/api/me", { method: "OPTIONS" }), env);
  assert.equal(res.status, 204);
  assert.match(res.headers.get("access-control-allow-headers"), /authorization/);
  assert.match(res.headers.get("access-control-allow-methods"), /DELETE/);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://carriage-eob.pages.dev");
}

// --- An account needs a real, fresh Singpass check ---
{
  let r = await call("POST", "/api/account", { body: { ...signup } });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, "ticket");
  const good = await ticketFor("sub-1", 17);
  const [gh, gp, gs] = good.split(".");
  r = await call("POST", "/api/account", { body: { ...signup, ticket: [gh, gp, (gs[0] === "A" ? "B" : "A") + gs.slice(1)].join(".") } });
  assert.equal(r.status, 401, "a tampered ticket is turned away");
  r = await call("POST", "/api/account", { body: { ...signup, ticket: await ticketFor("sub-x", 15) } });
  assert.equal(r.status, 403, "15 is too young");
  assert.equal(r.body.code, "age");
  r = await call("POST", "/api/account", { body: { ...signup, ticket: await ticketFor("sub-x", 19) } });
  assert.equal(r.status, 403, "19 is too old");
  assert.equal(await DB.prepare("SELECT COUNT(*) AS n FROM users").first("n"), 0, "nothing saved");
}

// --- What the phone sends is checked ---
{
  const ticket = await ticketFor("sub-1", 17);
  const bad = async (body, status = 400) => {
    const r = await call("POST", "/api/account", { body: { ...signup, ticket, ...body } });
    assert.equal(r.status, status, JSON.stringify(body).slice(0, 80));
    return r.body.error;
  };
  assert.match(await bad({ profile: { ...signup.profile, name: "  " } }), /first name/);
  assert.match(await bad({ profile: { ...signup.profile, bio: "x".repeat(301) } }), /bio is too long/);
  assert.match(await bad({ prefs: { window: 7 } }), /5, 10 or 15/);
  assert.match(await bad({ prefs: { minAge: 18, maxAge: 16 } }), /youngest/);
  assert.match(await bad({ prefs: { minAge: 21 } }), /16 to 18/);
  assert.match(await bad({ commute: { ...signup.commute, time: "7.40am" } }), /07:40/);
  assert.match(await bad({ commute: { ...signup.commute, days: ["Funday"] } }), /Mon, Tue/);
  assert.match(await bad({ commute: { ...signup.commute, legs: [{ line: "TE", idx: [1], times: [400] }] } }), /stops/);
  assert.match(await bad({ interests: "Music" }), /list/);
  let r = await call("POST", "/api/account", { raw: "{not json" });
  assert.equal(r.status, 400);
  r = await call("POST", "/api/account", { raw: JSON.stringify({ ...signup, ticket, pad: "x".repeat(17000) }) });
  assert.equal(r.status, 413);
}

// --- Making the account ---
let token1, userId;
{
  const r = await call("POST", "/api/account", { body: { ...signup, ticket: await ticketFor("sub-1", 17) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created, true);
  assert.match(r.body.token, /^[A-Za-z0-9_-]{43}$/);
  token1 = r.body.token;
  const me = r.body.me;
  userId = me.id;
  assert.equal(me.firstName, "Wei Ting");
  assert.equal(me.age, 17);
  assert.deepEqual(me.verified, { name: "WEI TING LEE", by: "singpass-staging", test: true });
  assert.deepEqual(me.interests, ["Music", "Anime", "Gaming"], "no repeats");
  assert.deepEqual(me.commute.days, ["Mon", "Fri"], "days in week order");
  assert.equal(me.commute.from, undefined, "the home address is never saved");
  assert.equal(me.profile.phone, undefined, "nor the phone number");
  const row = DB.raw.prepare("SELECT * FROM users").get();
  assert.ok(!JSON.stringify(row).includes("Marine Terrace|"), "no home address in the database");
  const s = DB.raw.prepare("SELECT * FROM sessions").get();
  assert.notEqual(s.token_hash, token1, "only a hash of the token is kept");
  assert.equal(s.expires_at - s.created_at, 180 * 86400);
  assert.equal(await databaseStatus(env), "working: 1 account");
}

// --- Using the account ---
{
  let r = await call("GET", "/api/me", { token: token1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.me.firstName, "Wei Ting");
  r = await call("GET", "/api/me");
  assert.equal(r.status, 401);
  assert.equal(r.body.code, "signed_out");
  r = await call("GET", "/api/me", { token: b64u(crypto.getRandomValues(new Uint8Array(32))) });
  assert.equal(r.status, 401, "a made-up token doesn't work");
  r = await call("PUT", "/api/me", { token: token1, body: { interests: ["Cars", "Investing", "Music"], profile: { ...signup.profile, name: "Tingting", bio: "New bio" } } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.me.interests, ["Cars", "Investing", "Music"]);
  assert.equal(r.body.me.firstName, "Tingting");
  assert.equal(r.body.me.profile.bio, "New bio");
  assert.equal(r.body.me.commute.board, "Marine Terrace", "the parts not sent stay the same");
  r = await call("PUT", "/api/me", { token: token1, body: { prefs: { window: 99 } } });
  assert.equal(r.status, 400);
  r = await call("GET", "/api/nothing", { token: token1 });
  assert.equal(r.status, 404);
}

// --- Signing in on another phone ---
let token2;
{
  let r = await call("POST", "/api/signin", { body: { ticket: await ticketFor("sub-2", 17) } });
  assert.equal(r.status, 404);
  assert.equal(r.body.code, "no_account");
  r = await call("POST", "/api/signin", { body: { ticket: await ticketFor("sub-1", 17, { name: "WEI TING LEE (NEW)" }) } });
  assert.equal(r.status, 200);
  token2 = r.body.token;
  assert.notEqual(token2, token1);
  assert.equal(r.body.me.id, userId);
  assert.equal(r.body.me.verified.name, "WEI TING LEE (NEW)", "the name is updated from Singpass");
  assert.equal(r.body.me.firstName, "Tingting", "the profile is kept");
  assert.equal((await call("GET", "/api/me", { token: token1 })).status, 200, "the first phone stays signed in");
}

// --- Signing up again with the same Singpass updates the same account ---
{
  const r = await call("POST", "/api/account", { body: { ...signup, ticket: await ticketFor("sub-1", 17) } });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, false);
  assert.equal(r.body.me.id, userId);
  assert.equal(r.body.me.firstName, "Wei Ting");
  assert.equal(await DB.prepare("SELECT COUNT(*) AS n FROM users").first("n"), 1);
}

// --- Sign-ins run out after 180 days without use ---
{
  DB.raw.exec("UPDATE sessions SET expires_at = 1000");
  assert.equal((await call("GET", "/api/me", { token: token1 })).status, 401);
  DB.raw.exec("DELETE FROM sessions");
  const r = await call("POST", "/api/signin", { body: { ticket: await ticketFor("sub-1", 17) } });
  token1 = r.body.token;
  token2 = (await call("POST", "/api/signin", { body: { ticket: await ticketFor("sub-1", 17) } })).body.token;
  // Used more than a day ago: using it now moves the end date
  DB.raw.exec("UPDATE sessions SET last_used = 1000, expires_at = 4102444800");
  assert.equal((await call("GET", "/api/me", { token: token1 })).status, 200);
  const s = DB.raw.prepare("SELECT MAX(last_used) AS t FROM sessions").get();
  assert.ok(s.t > 1000);
}

// --- Signing out, then deleting the account ---
{
  let r = await call("POST", "/api/signout", { token: token1 });
  assert.equal(r.status, 200);
  assert.equal((await call("GET", "/api/me", { token: token1 })).status, 401, "this phone is signed out");
  assert.equal((await call("GET", "/api/me", { token: token2 })).status, 200, "the other phone isn't");
  r = await call("DELETE", "/api/me", { token: token1 });
  assert.equal(r.status, 401, "a signed-out phone can't delete the account");
  r = await call("DELETE", "/api/me", { token: token2 });
  assert.equal(r.status, 200);
  assert.equal(r.body.deleted, true);
  assert.equal(await DB.prepare("SELECT COUNT(*) AS n FROM users").first("n"), 0);
  assert.equal(await DB.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"), 0);
  assert.equal((await call("GET", "/api/me", { token: token2 })).status, 401);
}

console.log("All account checks passed.");
