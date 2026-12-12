// A stand-in for Cloudflare D1, for the tests: the same calls (prepare, bind, first, all, run, batch),
// backed by Node's built-in SQLite, with schema.sql loaded. Not used by the real server.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function localD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const plain = r => (r ? { ...r } : null);
  const statement = (sql, args = []) => ({
    bind: (...more) => statement(sql, more.map(v => (v === undefined ? null : v))),
    first: async col => { const r = plain(db.prepare(sql).get(...args)); return r && col ? r[col] : r; },
    all: async () => ({ results: db.prepare(sql).all(...args).map(plain), success: true }),
    run: async () => { const i = db.prepare(sql).run(...args); return { success: true, meta: { changes: i.changes } }; },
    _now: () => db.prepare(sql).run(...args),
  });
  return {
    prepare: sql => statement(sql),
    // D1 runs a batch as one transaction: all or nothing
    batch: async list => {
      db.exec("BEGIN");
      try { const out = list.map(s => s._now()); db.exec("COMMIT"); return out; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    raw: db,
  };
}
