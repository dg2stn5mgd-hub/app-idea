-- Carriage's database (Cloudflare D1, named "carriage", bound to the carriage-live Worker as DB).
-- Safe to run again: it only creates what's missing.
--
-- What's kept, and what isn't:
--   kept:      Singpass's id for the person (not the NRIC), their name and date of birth from Singpass,
--              the first name they chose, profile, interests, who they want to meet, their commute
--              as MRT stations and times (what matching needs), and which OG sign-up code they used.
--   not kept:  NRIC, home address, phone number, photos, the session tokens themselves (only a hash).

CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,               -- Carriage's own random id
  sub         TEXT NOT NULL UNIQUE,           -- Singpass's id for this person; different for every app, not the NRIC
  src         TEXT NOT NULL,                  -- "singpass" or "singpass-staging" (test people)
  legal_name  TEXT NOT NULL,                  -- from Singpass; never shown to other students
  dob         TEXT NOT NULL,                  -- YYYY-MM-DD, from Singpass
  first_name  TEXT NOT NULL,                  -- the name other students see
  profile     TEXT NOT NULL DEFAULT '{}',     -- JSON: gender, school, schoolType, bio, spot, answers
  interests   TEXT NOT NULL DEFAULT '[]',     -- JSON list
  prefs       TEXT NOT NULL DEFAULT '{}',     -- JSON: minAge, maxAge, window
  commute     TEXT,                           -- JSON: time, via, days, board, alight, legs (stations only)
  og          TEXT,                           -- the orientation group whose sign-up code they used, e.g. "OG 7"
  signup_code TEXT,                           -- that code, so the accounts from a code that got out can be found
  created_at  INTEGER NOT NULL,               -- seconds since 1970
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,               -- SHA-256 of the token kept on the phone
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  last_used   INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- OG sign-up codes. Each orientation group (OG) gets one from its OGL, and a new account needs a working
-- code: Singpass proves the student's age, the code shows they're at the school. Make them with make-codes.mjs.
CREATE TABLE IF NOT EXISTS signup_codes (
  code        TEXT PRIMARY KEY,               -- 8 letters and numbers, kept without the dash, e.g. ABCD2345
  og          TEXT NOT NULL,                  -- which OG it's for, e.g. "OG 7"
  school      TEXT NOT NULL,                  -- e.g. "Nanyang JC"
  max_uses    INTEGER NOT NULL,               -- a bit more than the OG's size, so a code that gets out can't let many in
  uses        INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL,               -- seconds since 1970: codes stop working after orientation
  active      INTEGER NOT NULL DEFAULT 1,     -- 0 = turned off
  created_at  INTEGER NOT NULL
);

-- Waves: "I'd like to ride with you". Two waves, one each way, make a match. Only between students on the same
-- train (see /api/riders). A wave nobody answers ends after 7 days. "Not now" is private: the waver is never told.
CREATE TABLE IF NOT EXISTS waves (
  from_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,               -- when the wave was sent (seconds since 1970)
  declined    INTEGER NOT NULL DEFAULT 0,     -- 1 = the person waved at said "Not now"
  taken_back  INTEGER NOT NULL DEFAULT 0,     -- 1 = the waver took it back (kept, so taking back and waving again can't undo a "Not now")
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS waves_to ON waves(to_id);

-- Rides two matched students plan together. The planner (a) picks the day, carriage and how to spot them, and
-- answers up to 3 warm-up questions; the other (b) accepts with their own. Then it's booked for both.
CREATE TABLE IF NOT EXISTS rides (
  id           TEXT PRIMARY KEY,
  a_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- who planned it
  b_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- who it's with
  day          TEXT NOT NULL,              -- YYYY-MM-DD, Singapore time
  plan         TEXT NOT NULL,              -- JSON: line, start, end, at (the planner's minutes after midnight at start), car, seat
  a_part       TEXT NOT NULL,              -- JSON: spot, answers (what b sees)
  b_part       TEXT,                       -- JSON: spot, answers (what a sees), once b accepts
  status       TEXT NOT NULL,              -- planned | booked | cancelled
  cancelled_by TEXT,                       -- the id of whoever cancelled
  a_fb         TEXT,                       -- JSON: a's private feedback after the ride
  b_fb         TEXT,                       -- JSON: b's private feedback after the ride
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rides_a ON rides(a_id);
CREATE INDEX IF NOT EXISTS rides_b ON rides(b_id);

-- Messages. Before two students have met, only the app's quick messages ("I'm on the train") can be sent, and
-- only while they have a ride planned. Free chat comes after a ride, if both want to stay in touch.
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_to ON messages(to_id, id);
CREATE INDEX IF NOT EXISTS messages_from ON messages(from_id, id);

-- Blocks. Either way round, the two never see each other again (riders, waves, rides, messages).
CREATE TABLE IF NOT EXISTS blocks (
  from_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- who blocked
  to_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- who was blocked
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS blocks_to ON blocks(to_id);

-- Reports, for Carriage's team to look at. Kept after either account is deleted (no link to the users table), as the
-- safety record the privacy policy describes: up to 12 months after someone leaves.
CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id     TEXT NOT NULL,              -- who reported (account id, Singpass ID and name at the time)
  from_sub    TEXT NOT NULL,
  from_name   TEXT NOT NULL,
  about_id    TEXT NOT NULL,              -- who they reported
  about_sub   TEXT NOT NULL,
  about_name  TEXT NOT NULL,
  reason      TEXT NOT NULL,
  details     TEXT NOT NULL DEFAULT '',
  messages    TEXT,                       -- JSON: their last 20 messages together
  status      TEXT NOT NULL DEFAULT 'open',   -- open | done (set by the team)
  notes       TEXT,                       -- the team's notes
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_open ON reports(status, created_at);
CREATE INDEX IF NOT EXISTS reports_from ON reports(from_id, created_at);
CREATE INDEX IF NOT EXISTS reports_about ON reports(about_sub);

-- A database made before 12 Dec 2026 also needs these two columns (run once; "duplicate column" means it's done):
--   ALTER TABLE users ADD COLUMN og TEXT;
--   ALTER TABLE users ADD COLUMN signup_code TEXT;
