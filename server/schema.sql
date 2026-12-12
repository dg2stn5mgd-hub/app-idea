-- Carriage's database (Cloudflare D1, named "carriage", bound to the carriage-live Worker as DB).
-- Safe to run again: it only creates what's missing.
--
-- What's kept, and what isn't:
--   kept:      Singpass's id for the person (not the NRIC), their name and date of birth from Singpass,
--              the first name they chose, profile, interests, who they want to meet, and their commute
--              as MRT stations and times (what matching needs).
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
