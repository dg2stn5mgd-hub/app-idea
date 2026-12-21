// Carriage accounts, kept in the D1 database (binding DB; tables in schema.sql).
//
// An account can only be made with a fresh Singpass check: the app sends the signed ticket it got back
// from /auth/callback, so the name and date of birth come from Singpass, never from the phone.
// The phone then keeps a random sign-in token; the database keeps only its SHA-256 hash.
//
//   POST   /api/code      { code }                                         check an OG sign-up code (doesn't use it up)
//   POST   /api/account   { ticket, code, profile, interests, prefs, commute }   make the account (or update it), sign in
//   POST   /api/signin    { ticket }                                       sign in on another phone
//   GET    /api/me                                                         your own account
//   PUT    /api/me        { profile?, interests?, prefs?, commute? }       change it
//   POST   /api/signout                                                    sign this phone out
//   DELETE /api/me                                                         delete the account and everything in it
//   GET    /api/riders                                                     other students who share part of your commute
//   GET    /api/waves                                                      your waves: sent, waved at you, matched
//   POST   /api/waves            { to }                                    wave at someone on your train
//   POST   /api/waves/take-back  { to }                                    take your wave back
//   POST   /api/waves/not-now    { from }                                  hide someone's wave (they're never told)
//   GET    /api/rides                                                      your ride plans
//   POST   /api/rides            { to, day, plan, spot, answers }          plan a ride with a match
//   POST   /api/rides/accept     { id, spot, answers }                     accept a plan someone sent you
//   POST   /api/rides/cancel     { id }                                    cancel a plan
//   POST   /api/rides/met        { id }                                    "We've met" on the platform
//   POST   /api/rides/feedback   { id, rate, again, share, ctype, handle } your private answers after the ride
//   GET    /api/messages?after=N                                           your messages (after message N)
//   POST   /api/messages         { to, text }                              send a message
//   GET    /api/sync?after=N                                               waves, rides and new messages in one go (the app asks every few seconds)
//   POST   /api/blocks           { to }                                    block someone: you never see each other again
//   POST   /api/reports          { about, reason, details }                report someone to Carriage (and block them)
//
// Everything but /api/code, /api/account and /api/signin needs "Authorization: Bearer <token>".
//
// A new account also needs a working OG sign-up code (signup_codes in schema.sql). Each orientation group
// gets one from its OGL: Singpass proves the age, the code shows the student is at the school. The school
// on the account comes from the code, never from the phone.
// The variable SIGNUP_CODES switches this on: "required" = no account without a code. Anything else (or not
// set) = a code is checked and used if the app sends one, but isn't needed (until the app's code screen is live).

import { readTicket, ageOn, b64u, AGE_MIN, AGE_MAX } from "./singpass.js";

const SESSION_DAYS = 180;
const MAX_BODY = 16 * 1024;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);

class Problem extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

export async function handleApi(request, env, url, reply) {
  try {
    if (!env.DB) throw new Problem(503, "The database isn't connected yet.", "no_database");
    const route = request.method + " " + url.pathname;
    if (route === "POST /api/code") return reply(await checkCode(request, env), 200, env);
    if (route === "POST /api/account") return reply(await createAccount(request, env), 200, env);
    if (route === "POST /api/signin") return reply(await signIn(request, env), 200, env);
    if (route === "GET /api/me") return reply({ me: present(await signedIn(request, env)) }, 200, env);
    if (route === "PUT /api/me") return reply(await updateMe(request, env), 200, env);
    if (route === "POST /api/signout") return reply(await signOut(request, env), 200, env);
    if (route === "DELETE /api/me") return reply(await deleteMe(request, env), 200, env);
    if (route === "GET /api/riders") return reply(await riders(request, env), 200, env);
    if (route === "GET /api/waves") return reply(await wavesOf(env, await signedIn(request, env)), 200, env);
    if (route === "POST /api/waves") return reply(await wave(request, env), 200, env);
    if (route === "POST /api/waves/take-back") return reply(await takeBack(request, env), 200, env);
    if (route === "POST /api/waves/not-now") return reply(await notNow(request, env), 200, env);
    if (route === "GET /api/rides") return reply(await ridesOf(env, await signedIn(request, env)), 200, env);
    if (route === "POST /api/rides") return reply(await planRide(request, env), 200, env);
    if (route === "POST /api/rides/accept") return reply(await acceptRide(request, env), 200, env);
    if (route === "POST /api/rides/cancel") return reply(await cancelRide(request, env), 200, env);
    if (route === "POST /api/rides/met") return reply(await rideMet(request, env), 200, env);
    if (route === "POST /api/rides/feedback") return reply(await rideFeedback(request, env), 200, env);
    if (route === "GET /api/sync") {
      const me = await signedIn(request, env);
      const [waves, rides, messages] = await Promise.all([wavesOf(env, me), ridesOf(env, me), messagesOf(env, me, url.searchParams.get("after"))]);
      return reply({ ...waves, ...rides, ...messages }, 200, env);
    }
    if (route === "GET /api/messages") return reply(await messagesOf(env, await signedIn(request, env), url.searchParams.get("after")), 200, env);
    if (route === "POST /api/messages") return reply(await sendMessage(request, env), 200, env);
    if (route === "POST /api/blocks") return reply(await blockRoute(request, env), 200, env);
    if (route === "POST /api/reports") return reply(await report(request, env), 200, env);
    throw new Problem(404, "No such address.", "not_found");
  } catch (e) {
    if (e instanceof Problem) return reply({ error: e.message, code: e.code }, e.status, env);
    console.log(JSON.stringify({ api: "failed", path: url.pathname, error: String(e && e.message || e) }));
    return reply({ error: "Something went wrong on Carriage's side. Try again in a moment.", code: "server" }, 500, env);
  }
}

// For /check
export async function databaseStatus(env) {
  if (!env.DB) return "not connected: bind the D1 database as DB";
  try {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first("n");
    let codes;
    try {
      const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM signup_codes WHERE active = 1 AND expires_at > ? AND uses < max_uses").bind(now()).first("n");
      codes = `${c} sign-up code${c === 1 ? "" : "s"} open`;
    } catch (e) { codes = "no sign-up codes table yet: run schema.sql"; }
    return `working: ${n} account${n === 1 ? "" : "s"}, ${codes}, codes ${codesRequired(env) ? "required" : "optional (set SIGNUP_CODES=required)"}`;
  } catch (e) { return "connected, but the tables aren't there yet: run schema.sql"; }
}

// ---------- the routes ----------

async function createAccount(request, env) {
  const body = await readBody(request);
  const person = await fromTicket(env, body.ticket);
  const p = cleanProfile(body.profile, true);
  const fields = {
    first_name: p.name,
    interests: JSON.stringify(cleanInterests(body.interests || [])),
    prefs: JSON.stringify(cleanPrefs(body.prefs || {})),
    commute: body.commute ? JSON.stringify(cleanCommute(body.commute)) : null,
  };
  // A new account uses up one go of a working OG code. Someone signing up again with the same Singpass
  // already has an account: they keep its code and school.
  const existing = await env.DB.prepare("SELECT profile FROM users WHERE sub = ?").bind(person.sub).first();
  const used = existing || !(codesRequired(env) || body.code) ? null : await useCode(env, body.code);
  p.rest.school = used ? used.school : existing ? parse(existing.profile, {}).school || p.rest.school : p.rest.school;
  fields.profile = JSON.stringify(p.rest);
  const t = now(), id = randomId();
  let row;
  try {
    row = await env.DB.prepare(`INSERT INTO users (id, sub, src, legal_name, dob, first_name, profile, interests, prefs, commute, og, signup_code, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sub) DO UPDATE SET src = excluded.src, legal_name = excluded.legal_name, dob = excluded.dob,
          first_name = excluded.first_name, profile = excluded.profile, interests = excluded.interests,
          prefs = excluded.prefs, commute = excluded.commute, updated_at = excluded.updated_at
        RETURNING *`)
      .bind(id, person.sub, person.src, person.name, person.dob, fields.first_name, fields.profile,
        fields.interests, fields.prefs, fields.commute, used ? used.og : null, used ? used.code : null, t, t).first();
  } catch (e) {
    if (used) await env.DB.prepare("UPDATE signup_codes SET uses = MAX(uses - 1, 0) WHERE code = ?").bind(used.code).run();   // give the go back
    throw e;
  }
  const token = await newSession(env, row.id);
  return { token, me: present(row), created: row.id === id };
}

// ---------- OG sign-up codes ----------
const codesRequired = env => String(env.SIGNUP_CODES || "").trim().toLowerCase() === "required";
// 8 letters and numbers, without the ones that look alike (0 and O, 1, I and L). Shown as ABCD-2345.
export const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_SHAPE = new RegExp(`^[${CODE_LETTERS}]{8}$`);

function readCode(raw) {
  const code = typeof raw === "string" ? raw.toUpperCase().replace(/[\s-]/g, "") : "";
  if (!CODE_SHAPE.test(code)) throw new Problem(400, "Type the 8-letter code your OGL gave you. It looks like ABCD-2345.", "code_format");
  return code;
}

// Why a code can't be used right now, or null if it can
function codeTrouble(row, t) {
  if (!row) return new Problem(404, "That code doesn't work. Check it with your OGL.", "code_unknown");
  if (!row.active) return new Problem(403, "That code has been turned off. Ask your OGL for the new one.", "code_off");
  if (row.expires_at <= t) return new Problem(410, "That code has run out. Ask your OGL for a new one.", "code_expired");
  if (row.uses >= row.max_uses) return new Problem(409, "That code has been used by too many people. Ask your OGL for a new one.", "code_full");
  return null;
}

async function checkCode(request, env) {
  const code = readCode((await readBody(request)).code);
  const row = await env.DB.prepare("SELECT * FROM signup_codes WHERE code = ?").bind(code).first();
  const trouble = codeTrouble(row, now());
  if (trouble) throw trouble;
  return { signupCode: code, og: row.og, school: row.school };
}

// Uses up one go of a code in a single step (so two people can't take its last go), or says why it can't
async function useCode(env, raw) {
  const code = readCode(raw), t = now();
  const row = await env.DB.prepare(`UPDATE signup_codes SET uses = uses + 1
      WHERE code = ? AND active = 1 AND expires_at > ? AND uses < max_uses RETURNING og, school`).bind(code, t).first();
  if (row) return { code, og: row.og, school: row.school };
  throw codeTrouble(await env.DB.prepare("SELECT * FROM signup_codes WHERE code = ?").bind(code).first(), t)
    || new Problem(409, "That code has been used by too many people. Ask your OGL for a new one.", "code_full");
}

async function signIn(request, env) {
  const body = await readBody(request);
  const person = await fromTicket(env, body.ticket);
  const found = await env.DB.prepare("SELECT id FROM users WHERE sub = ?").bind(person.sub).first();
  if (!found) throw new Problem(404, "There's no Carriage account for this Singpass yet. Tap Get started to make one.", "no_account");
  // Keep the name and birthday as Singpass has them now
  const row = await env.DB.prepare("UPDATE users SET legal_name = ?, dob = ?, src = ?, updated_at = ? WHERE id = ? RETURNING *")
    .bind(person.name, person.dob, person.src, now(), found.id).first();
  return { token: await newSession(env, row.id), me: present(row) };
}

async function updateMe(request, env) {
  const user = await signedIn(request, env);
  const body = await readBody(request);
  const sets = [], args = [];
  if (body.profile !== undefined) {
    const p = cleanProfile(body.profile, false);
    p.rest.school = parse(user.profile, {}).school || p.rest.school;    // the school came from the OG code, not the phone
    if (p.name) { sets.push("first_name = ?"); args.push(p.name); }
    sets.push("profile = ?"); args.push(JSON.stringify(p.rest));
  }
  if (body.interests !== undefined) { sets.push("interests = ?"); args.push(JSON.stringify(cleanInterests(body.interests))); }
  if (body.prefs !== undefined) { sets.push("prefs = ?"); args.push(JSON.stringify(cleanPrefs(body.prefs))); }
  if (body.commute !== undefined) { sets.push("commute = ?"); args.push(body.commute === null ? null : JSON.stringify(cleanCommute(body.commute))); }
  if (!sets.length) return { me: present(user) };
  const row = await env.DB.prepare(`UPDATE users SET ${sets.join(", ")}, updated_at = ? WHERE id = ? RETURNING *`)
    .bind(...args, now(), user.id).first();
  return { me: present(row) };
}

async function signOut(request, env) {
  const hash = await tokenHash(bearer(request));
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
  return { signedOut: true };
}

async function deleteMe(request, env) {
  const user = await signedIn(request, env);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM waves WHERE from_id = ? OR to_id = ?").bind(user.id, user.id),
    env.DB.prepare("DELETE FROM messages WHERE from_id = ? OR to_id = ?").bind(user.id, user.id),
    env.DB.prepare("DELETE FROM rides WHERE a_id = ? OR b_id = ?").bind(user.id, user.id),
    env.DB.prepare("DELETE FROM blocks WHERE from_id = ? OR to_id = ?").bind(user.id, user.id),
    // Reports stay (they hold no link to the account): the safety record in the privacy policy
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
  ]);
  console.log(JSON.stringify({ api: "account_deleted" }));
  return { deleted: true };
}

// ---------- matching: who's on your train ----------
const RIDER_MINUTES = 30;   // the app splits these into "on your train" (your timing setting) and "a bit earlier or later"
const MAX_RIDERS = 100;

// Other students whose saved commute shares part of yours: the same train line, the same way, at least one
// stop together, at most RIDER_MINUTES apart there, on a day you both ride. Only students at the same school,
// and only if each is in the ages the other wants to meet. Test people (Singpass staging) only see test people.
// Only the stretch you'd ride together comes back, with their times: never where they get on or off.
async function riders(request, env) {
  const me = await signedIn(request, env);
  if (!parse(me.commute, null)) return { riders: [], why: "no_commute" };
  return { riders: await ridersFor(env, me) };
}
async function ridersFor(env, me) {
  const mine = parse(me.commute, null);
  if (!mine || !Array.isArray(mine.legs)) return [];
  const myAge = ageOn(me.dob), myPrefs = agesWanted(parse(me.prefs, {})), mySchool = parse(me.profile, {}).school || "";
  const myDays = new Set(mine.days || []);
  const { results } = await env.DB.prepare(`SELECT id, first_name, dob, profile, interests, prefs, commute, og FROM users
      WHERE src = ? AND id != ? AND commute IS NOT NULL`).bind(me.src, me.id).all();
  const found = [], hidden = await blockedWith(env, me.id);
  for (const u of results || []) {
    if (hidden.has(u.id)) continue;
    const c = parse(u.commute, null), profile = parse(u.profile, {}), age = ageOn(u.dob), theirPrefs = agesWanted(parse(u.prefs, {}));
    if (!c || !Array.isArray(c.legs) || age === null) continue;
    if ((profile.school || "") !== mySchool) continue;
    if (age < myPrefs.minAge || age > myPrefs.maxAge || myAge < theirPrefs.minAge || myAge > theirPrefs.maxAge) continue;
    if (!(c.days || []).some(d => myDays.has(d))) continue;
    const legs = sharedLegs(mine.legs, c.legs);
    if (!legs.length) continue;
    found.push({ gap: Math.min(...legs.map(l => l.gap)),
      rider: { id: u.id, name: u.first_name, age, bio: profile.bio || "", interests: parse(u.interests, []), og: u.og || null,
        legs: legs.map(({ line, idx, times }) => ({ line, idx, times })) } });
  }
  found.sort((a, b) => a.gap - b.gap);
  return found.slice(0, MAX_RIDERS).map(f => f.rider);
}

// The parts of their legs that run with one of yours: same line, same way, 2 or more stops in common
function sharedLegs(mine, theirs) {
  const way = l => Math.sign(l.idx[l.idx.length - 1] - l.idx[0]);
  const out = [];
  for (const v of theirs) {
    if (!v || !Array.isArray(v.idx) || !Array.isArray(v.times)) continue;
    let best = null;
    for (const u of mine) {
      if (!u || u.line !== v.line || way(u) !== way(v)) continue;
      const idx = v.idx.filter(i => u.idx.includes(i));
      if (idx.length < 2) continue;
      const times = idx.map(i => v.times[v.idx.indexOf(i)]);
      const gap = Math.abs(times[0] - u.times[u.idx.indexOf(idx[0])]);
      if (gap <= RIDER_MINUTES && (!best || gap < best.gap)) best = { line: v.line, idx, times, gap };
    }
    if (best) out.push(best);
  }
  return out;
}
const agesWanted = p => ({
  minAge: Number.isInteger(p.minAge) ? p.minAge : AGE_MIN,
  maxAge: Number.isInteger(p.maxAge) ? p.maxAge : AGE_MAX,
});

// ---------- waves ----------
const WAVE_DAYS = 7, WAVES_PER_DAY = 30;

// Your waves, worked out from both directions: a match is two waves sent within WAVE_DAYS of each other
// (and then it stays); a wave nobody answers ends after WAVE_DAYS; a wave you said "Not now" to isn't listed.
async function wavesOf(env, me) {
  const t = now(), week = WAVE_DAYS * 86400;
  const { results } = await env.DB.prepare("SELECT from_id, to_id, created_at, declined FROM waves WHERE (from_id = ? OR to_id = ?) AND taken_back = 0")
    .bind(me.id, me.id).all();
  const out = {}, inc = {};
  for (const w of results || []) (w.from_id === me.id ? out : inc)[w.from_id === me.id ? w.to_id : w.from_id] = w;
  const sent = [], incoming = [], matched = [];
  for (const id of new Set([...Object.keys(out), ...Object.keys(inc)])) {
    const a = out[id], b = inc[id];
    if (a && b && Math.abs(a.created_at - b.created_at) <= week) matched.push({ id, at: Math.max(a.created_at, b.created_at) });
    else if (a && a.created_at > t - week) sent.push({ id, at: a.created_at });
    else if (b && !b.declined && b.created_at > t - week) incoming.push({ id, at: b.created_at });
  }
  const newest = (x, y) => y.at - x.at;
  return { sent: sent.sort(newest), incoming: incoming.sort(newest), matched: matched.sort(newest) };
}

const personId = (body, key) => typeof body[key] === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(body[key]) ? body[key]
  : bad("Who is this for?");

async function wave(request, env) {
  const me = await signedIn(request, env), to = personId(await readBody(request), "to"), t = now(), week = WAVE_DAYS * 86400;
  if (!(await ridersFor(env, me)).some(r => r.id === to)) throw new Problem(404, "You can only wave at people on your train.", "not_rider");
  const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM waves WHERE from_id = ? AND created_at > ?").bind(me.id, t - 86400).first("n");
  if (today >= WAVES_PER_DAY) throw new Problem(429, "That's a lot of waves for one day. Try again tomorrow.", "too_many_waves");
  // Waving again: an old wave that ended starts fresh; one taken back this week comes back as it was (a "Not now" stays)
  await env.DB.prepare(`INSERT INTO waves (from_id, to_id, created_at) VALUES (?, ?, ?)
      ON CONFLICT(from_id, to_id) DO UPDATE SET taken_back = 0,
        declined = CASE WHEN waves.created_at <= ? THEN 0 ELSE waves.declined END,
        created_at = CASE WHEN waves.created_at <= ? THEN excluded.created_at ELSE waves.created_at END`)
    .bind(me.id, to, t, t - week, t - week).run();
  const waves = await wavesOf(env, me);
  return { status: waves.matched.some(w => w.id === to) ? "matched" : "sent", ...waves };
}

async function takeBack(request, env) {
  const me = await signedIn(request, env), to = personId(await readBody(request), "to");
  await env.DB.prepare("UPDATE waves SET taken_back = 1 WHERE from_id = ? AND to_id = ?").bind(me.id, to).run();
  return wavesOf(env, me);
}

async function notNow(request, env) {
  const me = await signedIn(request, env), from = personId(await readBody(request), "from");
  await env.DB.prepare("UPDATE waves SET declined = 1 WHERE from_id = ? AND to_id = ?").bind(from, me.id).run();
  return wavesOf(env, me);
}

// ---------- rides ----------
const PLAN_DAYS = 14;    // how far ahead a ride can be planned
const sgToday = (plus = 0) => new Date(Date.now() + 8 * 3600e3 + plus * 86400e3).toISOString().slice(0, 10);
const ACTIVE = "status IN ('planned', 'booked') AND day >= ?";

// Your rides: plans from the last week on, and every ride you've been on (for "People you've met").
// Your own feedback comes back; theirs never does. Only what you both said yes to is shared, once you've both answered.
async function ridesOf(env, me) {
  const { results } = await env.DB.prepare("SELECT * FROM rides WHERE (a_id = ? OR b_id = ?) AND (day >= ? OR status = 'booked') ORDER BY day, created_at")
    .bind(me.id, me.id, sgToday(-7)).all();
  const hidden = await blockedWith(env, me.id);
  const rides = (results || []).filter(r => !hidden.has(r.a_id === me.id ? r.b_id : r.a_id)).map(r => {
    const planner = r.a_id === me.id, myFb = parse(planner ? r.a_fb : r.b_fb, null), theirFb = parse(planner ? r.b_fb : r.a_fb, null);
    return { id: r.id, with: planner ? r.b_id : r.a_id, planner, day: r.day, plan: parse(r.plan, {}), status: r.status,
      cancelledBy: r.cancelled_by ? (r.cancelled_by === me.id ? "me" : "them") : null,
      mine: parse(planner ? r.a_part : r.b_part, null), theirs: parse(planner ? r.b_part : r.a_part, null),
      met: { me: !!(myFb && myFb.met), them: !!(theirFb && theirFb.met) },
      feedback: myFb && myFb.rate ? { rate: myFb.rate, again: myFb.again, share: myFb.share, ctype: myFb.ctype, handle: myFb.handle } : null,
      outcome: outcomeOf(myFb, theirFb) };
  });
  // Who each ride is with, so people you've met still show up after your commute changes
  const ids = [...new Set(rides.map(r => r.with))], people = {};
  for (let k = 0; k < ids.length; k += 90) {
    const part = ids.slice(k, k + 90);
    const { results: us } = await env.DB.prepare(`SELECT id, first_name, dob, profile, interests, og FROM users WHERE id IN (${part.map(() => "?").join(",")})`)
      .bind(...part).all();
    for (const u of us || []) people[u.id] = { name: u.first_name, age: ageOn(u.dob), bio: parse(u.profile, {}).bio || "", interests: parse(u.interests, []), og: u.og || null };
  }
  return { rides, people };
}
// After both have answered: ride again if both said yes; friends (and each other's contact) if both said yes to sharing.
// Nobody learns who said no, or anyone's rating.
function outcomeOf(mine, theirs) {
  if (!mine || !mine.rate || !theirs || !theirs.rate) return null;
  const showed = mine.rate !== "noshow" && theirs.rate !== "noshow";
  const friends = showed && mine.share === "yes" && theirs.share === "yes";
  return { again: showed && mine.again === "yes" && theirs.again === "yes", friends,
    contact: friends ? { type: theirs.ctype, handle: theirs.handle } : null };
}
// Free chat: once you've been on a ride together and both wanted to ride again or stay in touch
async function canChatFreely(env, x, y) {
  const { results } = await env.DB.prepare("SELECT a_id, a_fb, b_fb FROM rides WHERE ((a_id = ? AND b_id = ?) OR (a_id = ? AND b_id = ?)) AND status = 'booked' AND a_fb IS NOT NULL AND b_fb IS NOT NULL")
    .bind(x, y, y, x).all();
  return (results || []).some(r => { const o = outcomeOf(parse(r.a_fb, null), parse(r.b_fb, null)); return o && (o.again || o.friends); });
}
const activeRide = (env, x, y) => env.DB.prepare(`SELECT * FROM rides WHERE ((a_id = ? AND b_id = ?) OR (a_id = ? AND b_id = ?)) AND ${ACTIVE}`)
  .bind(x, y, y, x, sgToday(-1)).first();

// What each of you shows the other: how to spot you, and up to 3 warm-up answers
function cleanPart(body) {
  const spot = text(body.spot, 80, "How to spot you");
  if (!spot) bad("Add how they can spot you.");
  const answers = {};
  if (body.answers !== undefined) {
    if (!body.answers || typeof body.answers !== "object" || Array.isArray(body.answers) || Object.keys(body.answers).length > 3) bad("Up to 3 warm-up answers.");
    for (const [q, a] of Object.entries(body.answers)) { const ans = text(a, 150, "An answer"); if (ans) answers[text(q, 80, "A question")] = ans; }
  }
  return { spot, answers };
}
function cleanPlan(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) bad("The plan is missing.");
  if (typeof p.line !== "string" || !/^[A-Za-z0-9:_-]{1,24}$/.test(p.line)) bad("The train line isn't right.");
  if (!Number.isInteger(p.at) || p.at < 0 || p.at >= 2880) bad("The meeting time isn't right.");
  if (p.car !== undefined && p.car !== null && !(Number.isInteger(p.car) && p.car >= 1 && p.car <= 12)) bad("The carriage isn't right.");
  return { line: p.line, start: text(p.start, 60, "The station"), end: text(p.end, 60, "The station"), at: p.at,
    car: p.car || null, seat: text(p.seat, 30, "The seat") };
}

async function planRide(request, env) {
  const me = await signedIn(request, env), body = await readBody(request), to = personId(body, "to");
  if (!(await wavesOf(env, me)).matched.some(w => w.id === to)) throw new Problem(403, "You can plan a ride once you've both waved.", "not_matched");
  if (typeof body.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.day) || body.day < sgToday() || body.day > sgToday(PLAN_DAYS))
    bad(`Pick a day in the next ${PLAN_DAYS} days.`);
  const plan = cleanPlan(body.plan), part = cleanPart(body);
  if (await activeRide(env, me.id, to)) throw new Problem(409, "You already have a ride planned together.", "ride_exists");
  const t = now();
  await env.DB.prepare("INSERT INTO rides (id, a_id, b_id, day, plan, a_part, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'planned', ?, ?)")
    .bind(randomId(), me.id, to, body.day, JSON.stringify(plan), JSON.stringify(part), t, t).run();
  return ridesOf(env, me);
}

async function myRide(env, me, body) {
  const id = typeof body.id === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(body.id) ? body.id : bad("Which ride?");
  const r = await env.DB.prepare("SELECT * FROM rides WHERE id = ? AND (a_id = ? OR b_id = ?)").bind(id, me.id, me.id).first();
  if (!r) throw new Problem(404, "That ride plan isn't there any more.", "no_ride");
  return r;
}
async function acceptRide(request, env) {
  const me = await signedIn(request, env), body = await readBody(request), r = await myRide(env, me, body);
  if (r.b_id !== me.id) throw new Problem(403, "Only the person a plan was sent to can accept it.", "not_yours");
  if (r.status !== "planned") throw new Problem(409, r.status === "cancelled" ? "That plan was cancelled." : "You've already accepted it.", "ride_" + r.status);
  await env.DB.prepare("UPDATE rides SET status = 'booked', b_part = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(cleanPart(body)), now(), r.id).run();
  return ridesOf(env, me);
}
async function cancelRide(request, env) {
  const me = await signedIn(request, env), r = await myRide(env, me, await readBody(request));
  if (r.status !== "cancelled") await env.DB.prepare("UPDATE rides SET status = 'cancelled', cancelled_by = ?, updated_at = ? WHERE id = ?").bind(me.id, now(), r.id).run();
  return ridesOf(env, me);
}

// The ride day has come (test people can skip ahead, to try the whole thing in one go)
async function bookedRideNow(env, me, body) {
  const r = await myRide(env, me, body);
  if (r.status !== "booked") throw new Problem(409, r.status === "cancelled" ? "That ride was cancelled." : "That ride hasn't been accepted yet.", "ride_" + r.status);
  if (r.day > sgToday() && me.src === "singpass") throw new Problem(409, "That ride hasn't happened yet.", "ride_later");
  return r;
}
async function saveFb(env, me, r, change) {
  const col = r.a_id === me.id ? "a_fb" : "b_fb", fb = { ...parse(r[col], {}), ...change };
  await env.DB.prepare(`UPDATE rides SET ${col} = ?, updated_at = ? WHERE id = ?`).bind(JSON.stringify(fb), now(), r.id).run();
}
async function rideMet(request, env) {
  const me = await signedIn(request, env), r = await bookedRideNow(env, me, await readBody(request));
  await saveFb(env, me, r, { met: true });
  return ridesOf(env, me);
}
async function rideFeedback(request, env) {
  const me = await signedIn(request, env), body = await readBody(request), r = await bookedRideNow(env, me, body);
  const rate = ["great", "okay", "meh", "noshow"].includes(body.rate) ? body.rate : bad("How did the ride go?");
  const yes = v => v === "yes" ? "yes" : "no";
  const showed = rate !== "noshow", again = showed ? yes(body.again) : "no", share = showed ? yes(body.share) : "no";
  const ctype = ["Telegram", "Instagram", "Phone"].includes(body.ctype) ? body.ctype : "Telegram";
  const handle = share === "yes" ? text(body.handle, 40, "Your contact") : "";
  if (share === "yes" && !handle) bad(`Add your ${ctype} so they can find you.`);
  await saveFb(env, me, r, { rate, again, share, ctype: share === "yes" ? ctype : "", handle });
  return ridesOf(env, me);
}

// ---------- messages ----------
// Before meeting, only these (the app's quick messages and ride-day messages), and only with a ride planned
export const QUICK_MESSAGES = ["Running late, I'll take the next one", "I'm on the train", "I'm in the carriage now", "Can't make it today",
  "See you soon!", "I'm on my way", "Running late, 5 min", "I'm here", "Which carriage are you in?", "I see you!"];
const MESSAGES_PER_HOUR = 60;

async function messagesOf(env, me, after) {
  const n = /^\d{1,15}$/.test(after || "") ? Number(after) : null;
  const q = n === null
    ? env.DB.prepare("SELECT * FROM (SELECT * FROM messages WHERE from_id = ? OR to_id = ? ORDER BY id DESC LIMIT 300) ORDER BY id").bind(me.id, me.id)
    : env.DB.prepare("SELECT * FROM messages WHERE (from_id = ? OR to_id = ?) AND id > ? ORDER BY id LIMIT 500").bind(me.id, me.id, n);
  const { results } = await q.all(), hidden = await blockedWith(env, me.id);
  return { messages: (results || []).filter(m => !hidden.has(m.from_id === me.id ? m.to_id : m.from_id)).map(m => ({ id: m.id, mine: m.from_id === me.id, with: m.from_id === me.id ? m.to_id : m.from_id, text: m.text, at: m.created_at })) };
}

async function sendMessage(request, env) {
  const me = await signedIn(request, env), body = await readBody(request), to = personId(body, "to");
  const msg = text(body.text, 300, "A message");
  if (!msg) bad("Write a message first.");
  if ((await blockedWith(env, me.id)).has(to)) throw new Problem(403, "You can't message this person.", "no_chat");
  if (!(await canChatFreely(env, me.id, to))) {
    if (!(await activeRide(env, me.id, to))) throw new Problem(403, "You can message someone once you've planned a ride together.", "no_chat");
    if (!QUICK_MESSAGES.includes(msg)) throw new Problem(403, "Before your first ride you can only send quick messages. Save the talking for the train.", "quick_only");
  }
  const t = now();
  const sent = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE from_id = ? AND created_at > ?").bind(me.id, t - 3600).first("n");
  if (sent >= MESSAGES_PER_HOUR) throw new Problem(429, "That's a lot of messages. Take a break and try again later.", "too_many_messages");
  const row = await env.DB.prepare("INSERT INTO messages (from_id, to_id, text, created_at) VALUES (?, ?, ?, ?) RETURNING id").bind(me.id, to, msg, t).first();
  return { message: { id: row.id, mine: true, with: to, text: msg, at: t } };
}

// ---------- signing in ----------

async function fromTicket(env, ticket) {
  const data = typeof ticket === "string" && ticket.length < 4096 ? await readTicket(env, ticket) : null;
  if (!data || !data.sub || !data.dob) throw new Problem(401, "Your Singpass sign-up has run out. Please sign up with Singpass again.", "ticket");
  const age = ageOn(data.dob);
  if (age === null || age < AGE_MIN || age > AGE_MAX) throw new Problem(403, `Carriage is only for students aged ${AGE_MIN} to ${AGE_MAX}.`, "age");
  return { sub: String(data.sub), name: String(data.name || ""), dob: data.dob, src: data.src === "singpass" ? "singpass" : "singpass-staging" };
}

async function newSession(env, userId) {
  const bytes = crypto.getRandomValues(new Uint8Array(32)), token = b64u(bytes), t = now();
  // Clear out this person's expired sign-ins while we're here
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(userId, t),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, last_used, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await tokenHash(token), userId, t, t, t + SESSION_DAYS * 86400),
  ]);
  return token;
}

async function signedIn(request, env) {
  const token = bearer(request), t = now();
  const row = token && await env.DB.prepare(`SELECT users.*, sessions.token_hash AS _hash, sessions.last_used AS _used
      FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?`)
    .bind(await tokenHash(token), t).first();
  if (!row) throw new Problem(401, "You're signed out. Sign in with Singpass again.", "signed_out");
  // Each sign-in lasts SESSION_DAYS from when it was last used (written at most once a day)
  if (t - row._used > 86400) {
    await env.DB.prepare("UPDATE sessions SET last_used = ?, expires_at = ? WHERE token_hash = ?").bind(t, t + SESSION_DAYS * 86400, row._hash).run();
  }
  return row;
}

const bearer = request => {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get("authorization") || "");
  return m ? m[1] : null;
};
const tokenHash = async token => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(String(token)))));
const randomId = () => b64u(crypto.getRandomValues(new Uint8Array(12)));

const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; } };

// What the app gets back about its own account
function present(row) {
  return {
    id: row.id, firstName: row.first_name, age: ageOn(row.dob), dob: row.dob, og: row.og || null,
    verified: { name: row.legal_name, by: row.src, test: row.src !== "singpass" },
    profile: parse(row.profile, {}), interests: parse(row.interests, []), prefs: parse(row.prefs, {}),
    commute: parse(row.commute, null), createdAt: row.created_at,
  };
}

// ---------- checking what the phone sends ----------

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Problem(413, "That's too much to save at once.", "too_big");
  try {
    const body = JSON.parse(text || "{}");
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch (e) {}
  throw new Problem(400, "The app sent something the server couldn't read.", "bad_json");
}

const bad = (what) => { throw new Problem(400, what, "invalid"); };
// ---------- blocks and reports ----------
// A block works both ways and can't be undone: neither of you sees the other on Rides, in waves, rides or chats again.
// Their waves go, and any ride you'd planned is cancelled.
async function blockedWith(env, id) {
  const { results } = await env.DB.prepare("SELECT to_id AS id FROM blocks WHERE from_id = ? UNION SELECT from_id AS id FROM blocks WHERE to_id = ?").bind(id, id).all();
  return new Set((results || []).map(r => r.id));
}
async function someoneElse(env, me, id) {
  const them = id !== me.id && await env.DB.prepare("SELECT id, sub, legal_name, first_name FROM users WHERE id = ? AND src = ?").bind(id, me.src).first();
  if (!them) throw new Problem(404, "We couldn't find that person.", "not_found");
  return them;
}
function blockSteps(env, me, them) {
  const t = now();
  return [
    env.DB.prepare("INSERT INTO blocks (from_id, to_id, created_at) VALUES (?, ?, ?) ON CONFLICT(from_id, to_id) DO NOTHING").bind(me.id, them.id, t),
    env.DB.prepare("DELETE FROM waves WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)").bind(me.id, them.id, them.id, me.id),
    env.DB.prepare(`UPDATE rides SET status = 'cancelled', cancelled_by = ?, updated_at = ? WHERE ((a_id = ? AND b_id = ?) OR (a_id = ? AND b_id = ?)) AND ${ACTIVE}`)
      .bind(me.id, t, me.id, them.id, them.id, me.id, sgToday()),
  ];
}
async function blockRoute(request, env) {
  const me = await signedIn(request, env), them = await someoneElse(env, me, personId(await readBody(request), "to"));
  await env.DB.batch(blockSteps(env, me, them));
  return { blocked: true };
}
// A report goes to Carriage's team (read in the Cloudflare dashboard: see server/README.md), with your last messages
// together so they can see what happened. Reporting someone also blocks them.
export const REPORT_REASONS = ["Made me uncomfortable", "Rude or mean", "Asked for personal details", "Not who they said they were", "Didn't show up", "Something else"];
const REPORTS_PER_DAY = 10;
async function report(request, env) {
  const me = await signedIn(request, env), body = await readBody(request), them = await someoneElse(env, me, personId(body, "about"));
  const reason = REPORT_REASONS.includes(body.reason) ? body.reason : bad("Pick what happened.");
  const details = text(body.details, 500, "What happened");
  if (reason === "Something else" && !details) bad("Tell us what happened.");
  const t = now(), recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE from_id = ? AND created_at > ?").bind(me.id, t - 86400).first();
  if (recent && recent.n >= REPORTS_PER_DAY) throw new Problem(429, "You've sent a lot of reports today. Email carriagelabs@gmail.com and we'll help.", "too_many_reports");
  const { results } = await env.DB.prepare("SELECT from_id, text, created_at FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY id DESC LIMIT 20")
    .bind(me.id, them.id, them.id, me.id).all();
  const chat = (results || []).reverse().map(m => ({ by: m.from_id === me.id ? "reporter" : "reported", text: m.text, at: m.created_at }));
  const who = u => `${u.legal_name} (${u.first_name})`;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO reports (from_id, from_sub, from_name, about_id, about_sub, about_name, reason, details, messages, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(me.id, me.sub, who(me), them.id, them.sub, who(them), reason, details, JSON.stringify(chat), t),
    ...blockSteps(env, me, them),
  ]);
  console.log(JSON.stringify({ api: "report" }));
  return { reported: true, blocked: true };
}

function text(v, max, what) {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") bad(`${what} should be text.`);
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (s.length > max) bad(`${what} is too long (at most ${max} characters).`);
  return s;
}

function cleanProfile(p, needName) {
  if (!p || typeof p !== "object" || Array.isArray(p)) bad("The profile is missing.");
  const name = text(p.name, 30, "Your first name");
  if (needName && !name) bad("Add your first name.");
  const answers = {};
  if (p.answers && typeof p.answers === "object" && !Array.isArray(p.answers)) {
    const entries = Object.entries(p.answers);
    if (entries.length > 6) bad("Too many profile questions.");
    for (const [q, a] of entries) answers[text(q, 80, "A question")] = text(a, 150, "An answer");
  }
  return {
    name,
    rest: {
      gender: text(p.gender, 20, "Gender"), school: text(p.school, 80, "School"), schoolType: text(p.schoolType, 30, "School type"),
      bio: text(p.bio, 300, "Your bio"), spot: text(p.spot, 80, "How to spot you"), answers,
    },
  };
}

function cleanInterests(list) {
  if (!Array.isArray(list) || list.length > 20) bad("Interests should be a list of at most 20.");
  return [...new Set(list.map(x => text(x, 30, "An interest")).filter(Boolean))];
}

function cleanPrefs(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) bad("Who you want to meet is missing.");
  const age = (v, d) => v === undefined ? d : Number.isInteger(v) && v >= AGE_MIN && v <= AGE_MAX ? v : bad(`Ages should be ${AGE_MIN} to ${AGE_MAX}.`);
  const minAge = age(p.minAge, AGE_MIN), maxAge = age(p.maxAge, AGE_MAX);
  if (minAge > maxAge) bad("The youngest age is above the oldest.");
  const window = p.window === undefined ? 10 : [5, 10, 15].includes(p.window) ? p.window : bad("Timing should be 5, 10 or 15 minutes.");
  return { minAge, maxAge, window };
}

// The commute as stations and times only (the home address stays on the phone)
function cleanCommute(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) bad("The commute is missing.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time || "")) bad("The commute time should look like 07:40.");
  const via = ["mrt", "bus", "any"].includes(c.via) ? c.via : "mrt";
  if (!Array.isArray(c.days) || !c.days.every(d => DAYS.includes(d))) bad("Days should be like Mon, Tue.");
  const days = DAYS.filter(d => c.days.includes(d));
  if (!Array.isArray(c.legs) || !c.legs.length || c.legs.length > 6) bad("The commute route is missing.");
  const legs = c.legs.map(l => {
    if (!l || typeof l.line !== "string" || !/^[A-Za-z0-9:_-]{1,24}$/.test(l.line)) bad("A train line in the commute isn't right.");
    const ok = a => Array.isArray(a) && a.length >= 2 && a.length <= 80 && a.every(Number.isInteger);
    if (!ok(l.idx) || !ok(l.times) || l.idx.length !== l.times.length) bad("The stops in the commute aren't right.");
    if (!l.times.every(t => t >= 0 && t < 2880)) bad("The times in the commute aren't right.");
    return { line: l.line, idx: l.idx, times: l.times };
  });
  return { time: c.time, via, days, board: text(c.board, 60, "The first station"), alight: text(c.alight, 60, "The last station"), legs };
}
