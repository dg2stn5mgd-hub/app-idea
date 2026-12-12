# Carriage live-data server

This small server gets **live bus arrival times** and **MRT service alerts** from LTA DataMall, the same data the MyTransport.SG app uses, and passes them to the Carriage app.

You need it because LTA gives you a secret **account key**. If the key were inside the app, anyone could copy it. The server keeps it hidden.

```
Carriage app  →  this server (holds your secret key)  →  LTA DataMall
```

Setup is free and takes about 15 minutes, all in your web browser. Nothing to install.

## Step 1: Get an LTA DataMall account key

1. Go to the LTA DataMall "Request for API Access" page: https://datamall.lta.gov.sg/content/datamall/en/request-for-api.html
2. Fill in the form. For what you'll use it for, something like "A student project that matches commuters on the same bus" is fine.
3. LTA emails you an **AccountKey** (a long string of letters and numbers). Keep it private, like a password. Don't post it in a chat or put it in GitHub.

## Step 2: Create the server on Cloudflare (free)

1. Sign up at https://dash.cloudflare.com/sign-up. The free plan is enough (100,000 requests a day).
2. In the menu, open **Workers & Pages**, then **Create**, then **Create Worker**.
3. Name it `carriage-live` and click **Deploy**. Cloudflare gives it an address like `https://carriage-live.yourname.workers.dev`.
4. Click **Edit code**. Delete everything in the editor, paste in the whole of [`worker.js`](worker.js), then click **Deploy**.

## Step 3: Give the server your LTA key

1. Go back to the worker and open **Settings**, then **Variables and Secrets**.
2. Click **Add**, choose type **Secret**, name it exactly `LTA_ACCOUNT_KEY`, and paste your LTA key as the value.
3. Click **Deploy**.

## Step 4: Check it works

Open this in your browser, with your own worker address:

```
https://carriage-live.yourname.workers.dev/arrivals?stop=92071
```

You should see the next buses at Marine Terr Stn Exit 4, with their arrival times. Compare them with MyTransport.SG and they should match. Also try `/train-alerts`.

If you see an error, it tells you what's wrong (for example, the key is missing).

## Step 5: Connect the app

In `prototype/index.html`, find this line near the top:

```js
const LIVE_API = "";
```

Put your worker address between the quotes, then run `python3 prototype/make_new_user.py` so the new-user page gets it too. Open the **Ride day** screen and the times say **Live from LTA**.

**Note:** the claude.ai prototype links are locked down and can't fetch data from other websites, so they always show sample times. Live times work when the app runs from its own website or from the file on your computer.

## OneMap login: place search and walking directions

OneMap now asks for a login for place search too (without one it answers 401), so the place search in the app needs this. It also makes walks in navigation follow the streets, with turns like "Turn right onto Fort Road" (without it, walks are straight lines). Only you need an account: the server uses it for everyone.

1. Go to the OneMap API page, https://www.onemap.gov.sg/apidocs/, and click **Register**. Enter your email, open the email OneMap sends you, and choose a password. It's free.
2. In Cloudflare, open the `carriage-live` worker, then **Settings**, then **Variables and Secrets**. Add two, both of type **Secret**:
   - `ONEMAP_EMAIL`: the email you registered with
   - `ONEMAP_PASSWORD`: your OneMap password
3. Click **Deploy**, then open `/check`. It should say `"walkingDirections": "working: OneMap accepted the login"` and `"placeSearch": "working"`.

The server logs in to OneMap by itself and logs in again whenever the pass runs out (every 3 days). Walks it has worked out are reused for a week.

## Signing in with Singpass (keys)

Singpass checks that requests really come from Carriage using a pair of keys. The **private** halves are secrets; the server publishes only the **public** halves at `/.well-known/jwks.json`.

1. On your own device, open **https://carriage-eob.pages.dev/keys.html**. It makes two keys right there in the browser and never sends them anywhere.
2. In Cloudflare, open the `carriage-live` worker → **Settings** → **Variables and Secrets**, and add two **Secrets**: `AUTH_SIG_KEY` and `AUTH_ENC_KEY`, pasting each key from the page.
3. Deploy, then open `/check`. It should say `"signInKeys": "ready: both keys saved"`, and `/.well-known/jwks.json` should list two keys (with no `"d"` in them).

The keys saved on 9 December 2026 were made by Claude in the same way and sent straight to Cloudflare through its API, without being shown or saved anywhere else. Cloudflare can't show a secret again once it's saved, so there's no other copy. That's fine: to replace the keys, make new ones and save them over the old ones. Singpass reads the public halves from the JWKS address, so it picks up new keys by itself.

In the Singpass Developer Portal, the **JWKS endpoint** is `https://carriage-live.dg2stn5mgd.workers.dev/.well-known/jwks.json` and the **redirect URL** is `https://carriage-live.dg2stn5mgd.workers.dev/auth/callback`.

## Verify with Singpass (sign-up)

The code is in `singpass.js` (Myinfo v5, FAPI 2.0: pushed authorization request, PKCE, DPoP, private_key_jwt, encrypted ID token and userinfo). It asks Singpass only for **name** and **date of birth**, once at sign-up, and lets through only 16 to 18-year-olds.

1. The app's **Verify with Singpass** button (on "About you") saves the sign-up answers so far and opens `/auth/start?return=<the sign-up page>`.
2. The server sends the person to Singpass, and Singpass sends them back to `/auth/callback`. A short-lived encrypted cookie remembers the sign-in in between.
3. The server checks everything, then sends them back to the app: `#singpass=<ticket>` (name, date of birth, age and Singpass ID, signed by the server so it can trust it later), or `#singpass-error=age | cancelled | unavailable | failed`. Someone outside 16 to 18 gets `age` and none of their details.

Settings:
- Secrets `AUTH_SIG_KEY`, `AUTH_ENC_KEY` (above) and `AUTH_SESSION_KEY` (32 random bytes in base64url: locks the cookie and signs tickets).
- Optional variables `SINGPASS_ISSUER` and `SINGPASS_CLIENT_ID`. They default to **staging** (`https://stg-id.singpass.gov.sg/fapi`) and the staging App ID. For production, set `SINGPASS_ISSUER` to `https://id.singpass.gov.sg/fapi` and `SINGPASS_CLIENT_ID` to the production App ID, and set `SINGPASS_TESTING` to `false` in the app.
- `/check` shows `"singpass": "ready: staging, app wlWCJN…"` when everything is in place.

Testing in staging uses Singpass's Myinfo test people (docs: Testing → Myinfo test personas). Log in with the person's NRIC and the shared test password from that page. In the 4 Oct 2026 list, `S7790714I` and `S7790610Z` are 17, and `S7790693B` is 20 (should be turned away).

Each Myinfo sign-in is charged (Myinfo Standard tier). Prices are on the Singpass Developer Portal's Billing page.

## Accounts (the database)

Accounts live in a Cloudflare D1 database named **carriage** (made 12 Dec 2026, ID `93c70a41-2ec8-4a8f-aaad-04e62141be75`, Asia-Pacific), connected to carriage-live as **DB**. The tables are in `schema.sql` (safe to run again). The code is `accounts.js`.

- An account can only be made right after Verify with Singpass: the app sends the signed ticket from `/auth/callback`, so the name and date of birth come from Singpass, not from the phone. Only 16 to 18-year-olds get in (checked again on the server).
- The phone gets a random sign-in token (it lasts 180 days from last use). The database keeps only a SHA-256 hash of it.
- Kept: Singpass's id for the person (not the NRIC), their name and date of birth, the first name they chose, gender, JC, bio, interests, who they want to meet, and the commute as **stations and times only**.
- Not kept: NRIC, phone number, home address (it stays on the phone), photos.
- Signing in on another phone: tap **Sign in** on the welcome screen and do Singpass again.
- **Delete my account** (Me tab) removes the person and all their sign-ins straight away.
- `/check` shows `"database": "working: N accounts, N sign-up codes open, codes optional"` (or `required`).

### Who's on your train (matching)

`GET /api/riders` compares your saved commute with everyone else's and returns the students who:
- ride the same train line the same way, with at least 2 stops in common,
- are there at most 30 minutes apart (the app splits them into "on your ride", using your timing setting, and "a bit earlier or later"),
- ride on at least one of the same days,
- are at the same school, and are each in the ages the other wants to meet.

Test people (Singpass staging) only see test people. Each rider comes back with first name, age, bio, interests, OG and **only the stretch you'd share**, with their times there: never where they get on or off, their full name, birthday or gender. In the app, a real account sees only these real students; the demo (Skip, or no account) keeps its made-up riders.

### Waves

A wave says "I'd like to ride with you". Two waves, one each way, make a match. Kept in the `waves` table.
- You can only wave at someone in your `/api/riders` list, at most 30 waves a day.
- A wave nobody answers ends after 7 days. A match (two waves within 7 days of each other) stays.
- **Not now** hides a wave from you. The waver is never told, and taking the wave back and sending it again doesn't bring it back (it can after the 7 days are up).
- Deleting an account deletes its waves too.
- The app checks for new waves when it opens, every minute while it's on screen, and after each wave you send. (Notifications when the app is closed come later, with Web Push.)

### Planning a ride, and messages

- After a match, one of you plans a ride: a day in the next 14 days, the carriage, how to spot you and up to 3 warm-up answers (`rides` table). The other accepts with their own, or says they can't make it. One plan at a time between two people; either can cancel.
- Before you've met, the only messages are the app's quick ones ("I'm on the train", "Running late, 5 min"…, the list is `QUICK_MESSAGES` in accounts.js), and only while you have a ride planned (until the day after it). At most 60 messages an hour.
- Deleting an account deletes its rides and messages too.

### After the ride

- On the platform, both tap "We've met" (`POST /api/rides/met`); the other person's phone sees it and the ride starts.
- After the ride, each says privately how it went, whether to ride again and whether to share a contact (`POST /api/rides/feedback`, saved in the ride's `a_fb` / `b_fb`). Nobody ever sees the other's rating.
- Once both have answered, each sees only what they **both** said yes to: riding again, and being friends (each gets the other's Telegram, Instagram or phone). If one said no, neither is told who. A no-show means no second ride and no contacts.
- People who both wanted to ride again or be friends can then chat freely. Booked rides stay listed, so "People you've met" keeps them.
- Real accounts can only answer once the ride day has come. Test accounts (Singpass staging) can answer straight away, so the app's "Prototype: skip ahead" buttons work in a test run.

### Blocks and reports

- **Block** (`POST /api/blocks`): works both ways and can't be undone. Neither person sees the other again on Rides, in waves, rides or chats; their waves are deleted and any planned ride is cancelled. The other person isn't told.
- **Report** (`POST /api/reports`): a reason (`REPORT_REASONS` in accounts.js), optional details (needed for "Something else"), and the pair's last 20 messages are saved in the `reports` table. Reporting also blocks. At most 10 reports a day each.
- Reports have no link to the users table, so they stay after either account is deleted: the safety record in the privacy policy (Singpass ID and name at the time).
- **Looking at reports.** Cloudflare dashboard → Storage & databases → D1 → `carriage` → Console, then run:
  `SELECT id, datetime(created_at, 'unixepoch', '+8 hours') AS sg_time, from_name, about_name, reason, details, messages FROM reports WHERE status = 'open' ORDER BY id;`
  When you've dealt with one: `UPDATE reports SET status = 'done', notes = 'what we did' WHERE id = 1;`
  Every report the same person got: `SELECT * FROM reports WHERE about_sub = (SELECT about_sub FROM reports WHERE id = 1);`

### OG sign-up codes

Each orientation group (OG) gets a code from its OGL. Singpass proves the student's age; the code shows they're at the school. The code's OG and school are saved with the account, and the school can't be changed from the phone afterwards.

- Make codes: `node server/make-codes.mjs --until 2027-03-31 --uses 40 --school "Nanyang JC" --sql "OG 1" "OG 2" ...` prints one code per OG (like `ABCD-2345`) and the SQL to add them. Run that SQL in Cloudflare → D1 → carriage → Console. Set `--uses` a bit above the OG's size, so a code that gets out can't let many people in.
- Turn a code off: `UPDATE signup_codes SET active = 0 WHERE code = 'ABCD2345';` (no dash).
- See who used a code: `SELECT first_name, og, created_at FROM users WHERE signup_code = 'ABCD2345';`
- **Required or optional:** the Worker variable `SIGNUP_CODES` = `required` means no new account without a working code. Not set (now) means a code is checked and used if the app sends one, but isn't needed. **Now `required`** (set 12 Dec, as a secret named SIGNUP_CODES, once the app's "Got your OG code?" step went live).
- Tests: `node server/test.mjs` runs `test-accounts.mjs` against a stand-in database (`d1-local.mjs`, Node's built-in SQLite).

Adding a binding (like the database) needs a full upload with `keep_bindings: ["plain_text", "secret_text"]` in the metadata, so the secrets stay. Code-only updates go to `/content` and keep everything.

## Optional: only let your app use the server

Once the app has its own website, add another variable called `ALLOWED_ORIGIN` with that site's address (for example `https://carriage.example.com`). Then only your app can use the server.

## What it answers

| Address | What you get |
|---|---|
| `/arrivals?stop=92071&service=150` | The next 3 buses of service 150 at stop 92071 |
| `/arrivals?stop=92071` | The next buses of every service at that stop |
| `/train-alerts` | Whether MRT lines are running normally, and any delay messages |
| `/search?q=dunman%20high%20school` | Places matching a school, building, address or postal code, with where they are (from OneMap, Singapore's official map; needs the OneMap secrets) |
| `/walk?from=1.2995,103.8823&to=1.2993,103.8746` | Walking directions between two points: the route's shape and each turn (needs the OneMap secrets) |
| `/.well-known/jwks.json` | Carriage's public keys for Singpass sign-in (never the private parts) |
| `/auth/start?return=…` | Starts Verify with Singpass and sends the person to Singpass |
| `/auth/callback` | Where Singpass sends people back; returns them to the app with a signed ticket |
| `POST /api/account`, `POST /api/signin` | Make an account / sign in, with a fresh Singpass ticket |
| `GET /api/riders` | Other students on your train (needs the sign-in token): only the stretch you'd ride together |
| `GET /api/waves`, `POST /api/waves` | Your waves (sent, waved at you, matched); wave at someone on your train. Also `/api/waves/take-back` and `/api/waves/not-now` |
| `GET /api/rides`, `POST /api/rides` | Your ride plans; plan one with a match. Also `/api/rides/accept` and `/api/rides/cancel` |
| `GET /api/messages?after=N`, `POST /api/messages` | Your messages; send one (quick messages only before you've met) |
| `POST /api/rides/met`, `POST /api/rides/feedback` | "We've met" on the platform; your private answers after the ride |
| `GET /api/sync?after=N` | Waves, rides and new messages in one go: the app asks every 4 to 10 seconds while it's on screen |
| `POST /api/blocks`, `POST /api/reports` | Block someone; report someone to Carriage (and block them) |
| `POST /api/code` | Check an OG sign-up code (doesn't use it up): `{signupCode, og, school}` |
| `GET`, `PUT`, `DELETE /api/me`, `POST /api/signout` | Your own account: see, change, delete it, or sign this phone out (needs the sign-in token) |
| `/check` | Whether your saved key looks right and LTA accepts it (never shows the key) |

Each bus has: the arrival time, minutes away, whether it's **tracked by GPS** or just from the timetable, how full it is (seats available, standing available, limited standing), and whether it's single-deck, double-deck or bendy.

Answers are reused for 20 seconds, because LTA only updates about that often. This saves your LTA quota.

## Testing without an LTA key

`node server/test.mjs` checks the server against a pretend LTA reply. It needs no internet and no key.
