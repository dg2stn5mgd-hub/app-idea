// Makes OG sign-up codes, one per orientation group, and prints the SQL that saves them in the database.
//
//   node server/make-codes.mjs --until 2027-03-31 --uses 40 "OG 1" "OG 2" "OG 3"
//
// --until    the last day the codes work (Singapore time). Default: 2027-03-31.
// --uses     how many accounts each code can make: a bit more than an OG's size. Default: 40.
// --school   default "Nanyang JC".
// --sql      print only the SQL (to pipe into the Cloudflare API or wrangler).
//
// Run the SQL with the Cloudflare API (POST .../d1/database/<id>/query with {"sql": "..."}) or
// `npx wrangler d1 execute carriage --remote --command "<SQL>"`. Then give each OGL their OG's code.
import { CODE_LETTERS } from "./accounts.js";

const args = process.argv.slice(2), labels = [], opt = { until: "2027-03-31", uses: "40", school: "Nanyang JC", sql: false };
for (let k = 0; k < args.length; k++) {
  const a = args[k];
  if (a === "--sql") opt.sql = true;
  else if (a.startsWith("--")) opt[a.slice(2)] = args[++k];
  else labels.push(a.trim());
}
const uses = Number(opt.uses), expires = Date.parse(`${opt.until}T23:59:59+08:00`) / 1000;
if (!labels.length || !labels.every(Boolean)) fail('Name at least one OG, e.g. node server/make-codes.mjs "OG 1" "OG 2"');
if (!Number.isInteger(uses) || uses < 1 || uses > 500) fail("--uses should be a whole number from 1 to 500.");
if (!(expires > Date.now() / 1000)) fail("--until should be a date in the future, like 2027-03-31.");
if (new Set(labels).size !== labels.length) fail("Each OG should be named once.");

// Random letters with no bias: bytes of 248 and up are thrown away, since 248 = 8 × 31
function newCode() {
  let code = "";
  while (code.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && code.length < 8) code += CODE_LETTERS[b % CODE_LETTERS.length];
  return code;
}
const made = new Set(), rows = labels.map(og => { let c; do c = newCode(); while (made.has(c)); made.add(c); return { og, code: c }; });
const q = s => "'" + String(s).replace(/'/g, "''") + "'", t = Math.floor(Date.now() / 1000);
const sql = "INSERT INTO signup_codes (code, og, school, max_uses, uses, expires_at, active, created_at) VALUES "
  + rows.map(r => `(${q(r.code)}, ${q(r.og)}, ${q(opt.school)}, ${uses}, 0, ${expires}, 1, ${t})`).join(", ") + ";";

if (opt.sql) console.log(sql);
else {
  const w = Math.max(...labels.map(l => l.length));
  console.log(`${rows.length} code${rows.length === 1 ? "" : "s"} for ${opt.school}, ${uses} accounts each, working until ${opt.until} (Singapore time):\n`);
  for (const r of rows) console.log(`  ${r.og.padEnd(w)}   ${r.code.slice(0, 4)}-${r.code.slice(4)}`);
  console.log(`\nSQL to save them:\n${sql}`);
}

function fail(why) { console.error(why); process.exit(1); }
