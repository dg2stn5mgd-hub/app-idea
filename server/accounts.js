// Carriage accounts, kept in the D1 database (binding DB; tables in schema.sql).
//
// An account can only be made with a fresh Singpass check: the app sends the signed ticket it got back
// from /auth/callback, so the name and date of birth come from Singpass, never from the phone.
// The phone then keeps a random sign-in token; the database keeps only its SHA-256 hash.
//
//   POST   /api/account   { ticket, profile, interests, prefs, commute }   make the account (or update it), sign in
//   POST   /api/signin    { ticket }                                       sign in on another phone
//   GET    /api/me                                                         your own account
//   PUT    /api/me        { profile?, interests?, prefs?, commute? }       change it
//   POST   /api/signout                                                    sign this phone out
//   DELETE /api/me                                                         delete the account and everything in it
//
// Everything but /api/account and /api/signin needs "Authorization: Bearer <token>".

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
    if (route === "POST /api/account") return reply(await createAccount(request, env), 200, env);
    if (route === "POST /api/signin") return reply(await signIn(request, env), 200, env);
    if (route === "GET /api/me") return reply({ me: present(await signedIn(request, env)) }, 200, env);
    if (route === "PUT /api/me") return reply(await updateMe(request, env), 200, env);
    if (route === "POST /api/signout") return reply(await signOut(request, env), 200, env);
    if (route === "DELETE /api/me") return reply(await deleteMe(request, env), 200, env);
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
    return `working: ${n} account${n === 1 ? "" : "s"}`;
  } catch (e) { return "connected, but the tables aren't there yet: run schema.sql"; }
}

// ---------- the routes ----------

async function createAccount(request, env) {
  const body = await readBody(request);
  const person = await fromTicket(env, body.ticket);
  const p = cleanProfile(body.profile, true);
  const fields = {
    first_name: p.name, profile: JSON.stringify(p.rest),
    interests: JSON.stringify(cleanInterests(body.interests || [])),
    prefs: JSON.stringify(cleanPrefs(body.prefs || {})),
    commute: body.commute ? JSON.stringify(cleanCommute(body.commute)) : null,
  };
  const t = now(), id = randomId();
  const row = await env.DB.prepare(`INSERT INTO users (id, sub, src, legal_name, dob, first_name, profile, interests, prefs, commute, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(sub) DO UPDATE SET src = excluded.src, legal_name = excluded.legal_name, dob = excluded.dob,
        first_name = excluded.first_name, profile = excluded.profile, interests = excluded.interests,
        prefs = excluded.prefs, commute = excluded.commute, updated_at = excluded.updated_at
      RETURNING *`)
    .bind(id, person.sub, person.src, person.name, person.dob, fields.first_name, fields.profile,
      fields.interests, fields.prefs, fields.commute, t, t).first();
  const token = await newSession(env, row.id);
  return { token, me: present(row), created: row.id === id };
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
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
  ]);
  console.log(JSON.stringify({ api: "account_deleted" }));
  return { deleted: true };
}

// ---------- signing in ----------

async function fromTicket(env, ticket) {
  const data = typeof ticket === "string" && ticket.length < 4096 ? await readTicket(env, ticket) : null;
  if (!data || !data.sub || !data.dob) throw new Problem(401, "Your Singpass check has run out. Verify with Singpass again.", "ticket");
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

// What the app gets back about its own account
function present(row) {
  const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; } };
  return {
    id: row.id, firstName: row.first_name, age: ageOn(row.dob), dob: row.dob,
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
