// Checks for matching (GET /api/riders in server/accounts.js), with a stand-in database. Run by server/test.mjs.
import assert from "node:assert/strict";
import worker from "./worker.js";
import { makeTicket, b64u } from "./singpass.js";
import { localD1 } from "./d1-local.mjs";

const HOST = "https://carriage-live.dg2stn5mgd.workers.dev";
const env = { AUTH_SESSION_KEY: b64u(crypto.getRandomValues(new Uint8Array(32))), ALLOWED_ORIGIN: "https://carriage-eob.pages.dev", DB: localD1() };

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

// A Thomson-East Coast line ride towards the city: stops 26 → 22, two minutes apart, from a start time
const te = (from, to, start) => {
  const idx = [], times = [];
  for (let i = from, t = start; ; i += Math.sign(to - from), t += 2) { idx.push(i); times.push(t); if (i === to) break; }
  return { line: "TE", idx, times };
};
let n = 0;
async function person(name, { age = 17, legs = [te(26, 22, 460)], days = ["Mon", "Fri"], school = "Nanyang JC", prefs = {}, src = "singpass-staging", commute = true, bio = "" } = {}) {
  const ticket = await makeTicket(env, { sub: `rider-${++n}`, name: name.toUpperCase() + " TAN", dob: bornYearsAgo(age), age, src });
  const r = await call("POST", "/api/account", { body: {
    ticket, profile: { name, gender: "Female", school, schoolType: "Junior college", bio },
    interests: ["Music", "Anime"], prefs: { minAge: 16, maxAge: 18, window: 10, ...prefs },
    commute: commute ? { time: "07:40", via: "mrt", days, board: "Marine Terrace", alight: "Tanjong Rhu", legs } : undefined,
  } });
  assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
  return r.body.token;
}

const me = await person("Wei Ting", { bio: "Sleeps on the train" });
const bea = await person("Bea", { legs: [te(28, 23, 458)], bio: "Debate club" });             // on at 28, at stop 26 at 07:42: 2 minutes off
await person("Cal", { legs: [te(22, 26, 460)] });                                               // the other way
await person("Dev", { legs: [te(26, 22, 505)] });                                               // 45 minutes later
await person("Eli", { legs: [te(22, 20, 468)] });                                               // only stop 22 in common
await person("Fay", { school: "Another JC" });                                                  // another school
await person("Gus", { days: ["Wed"] });                                                         // never rides on the same day
await person("Hui", { age: 16, prefs: { minAge: 18 } });                                        // only wants to meet 18-year-olds
await person("Ian", { src: "singpass" });                                                       // a real person: test people don't see them
await person("Jo", { commute: false });                                                         // no commute saved
await person("Kai", { legs: [{ line: "CC", idx: [5, 6, 7], times: [430, 432, 434] }, te(27, 24, 478)], bio: "Changes trains" });   // 20 minutes later

// --- Signed out: no list ---
{
  const r = await call("GET", "/api/riders");
  assert.equal(r.status, 401);
  assert.equal(r.body.code, "signed_out");
}

// --- Who's on your train ---
{
  const r = await call("GET", "/api/riders", { token: me });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.riders.map(x => x.name), ["Bea", "Kai"], "the closest in time comes first; the rest don't match");
  const [b, k] = r.body.riders;
  assert.equal(b.age, 17);
  assert.equal(b.bio, "Debate club");
  assert.deepEqual(b.interests, ["Music", "Anime"]);
  // Only the stretch you'd ride together: not where Bea gets on (28 and 27 are left out)
  assert.deepEqual(b.legs, [{ line: "TE", idx: [26, 25, 24, 23], times: [462, 464, 466, 468] }]);
  assert.deepEqual(k.legs, [{ line: "TE", idx: [26, 25, 24], times: [480, 482, 484] }], "Kai's first train isn't shared");
  // Nothing private comes back
  assert.deepEqual(Object.keys(b).sort(), ["age", "bio", "id", "interests", "legs", "name", "og"]);
  assert.doesNotMatch(JSON.stringify(r.body), /TAN|Marine Terrace|Tanjong Rhu|Female|dob|sub|rider-/);
}

// --- It works both ways ---
{
  const r = await call("GET", "/api/riders", { token: bea });
  assert.deepEqual(r.body.riders.map(x => x.name), ["Wei Ting", "Kai"]);
  assert.deepEqual(r.body.riders[0].legs, [{ line: "TE", idx: [26, 25, 24, 23], times: [460, 462, 464, 466] }]);
}

// --- Changing who you want to meet, your days or your commute changes the list ---
{
  await call("PUT", "/api/me", { token: me, body: { prefs: { minAge: 18, maxAge: 18, window: 10 } } });
  assert.deepEqual((await call("GET", "/api/riders", { token: me })).body.riders, [], "nobody is 18");
  await call("PUT", "/api/me", { token: me, body: { prefs: { minAge: 16, maxAge: 18, window: 10 } } });
  await call("PUT", "/api/me", { token: me, body: { commute: { time: "07:40", via: "mrt", days: ["Wed"], board: "Marine Terrace", alight: "Tanjong Rhu", legs: [te(26, 22, 460)] } } });
  assert.deepEqual((await call("GET", "/api/riders", { token: me })).body.riders.map(x => x.name), ["Gus"], "on Wednesdays only Gus rides");
  await call("PUT", "/api/me", { token: me, body: { commute: null } });
  const r = await call("GET", "/api/riders", { token: me });
  assert.deepEqual(r.body, { riders: [], why: "no_commute" });
}

// --- A deleted account is gone from everyone's list ---
{
  await call("DELETE", "/api/me", { token: me });
  assert.deepEqual((await call("GET", "/api/riders", { token: bea })).body.riders.map(x => x.name), ["Kai"]);
}

console.log("All matching checks passed.");
