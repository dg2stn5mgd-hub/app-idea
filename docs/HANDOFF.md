# Carriage: where things stand (handover for a new chat)

Last updated: 12 December 2026. Read this first, then README.md, before doing anything.

## About the person
- Issac, 17, JC student in Singapore (not a coder). Explain things simply, step by step, with screenshots as the main way of working together.
- His mother, **Tsai Chiung Pei**, owns the business and does anything that needs an adult (her Singpass).

## The app
- **Carriage**: helps JC1s make friends with schoolmates who take the same MRT to school. Friends only, no dating. **Audience (decided 12 Dec): JC1s at Nanyang JC (NYJC) during orientation only** (around February), when everyone is new and most willing to talk, run together with the orientation group leaders (OGLs). Ages stay 16–18 because some JC1s are retaking the year. The app says "Made for NYJC Orientation", not "official": wait for the school/OGLs to agree before claiming more (and don't use the school crest without permission). The user is asking NYJC friends for tips to make it feel more NYJC; don't invent NYJC details (houses, colours, mascots). The school name lives in one place: `JC_NAME` / `JC_SHORT` at the top of the script. MRT only for now (bus routing built but switched off).
- Single-file prototype: `prototype/src/carriage.html` → run `python3 prototype/build.py` → test with `NODE_PATH=$(npm root -g) node prototype/test.js`.
- Live site (Cloudflare Pages, auto-deploys from branch `claude/app-idea-discussion-kvleg1`): https://carriage-eob.pages.dev (sign-up: /new-user). Bump `CACHE` in `prototype/sw.js` when shipping changes.
- Helper server (Cloudflare Worker "carriage-live"): https://carriage-live.dg2stn5mgd.workers.dev, code in `server/worker.js`, tests `node server/test.mjs`. Claude deploys it itself through the Cloudflare API (see "Cloudflare access for Claude" below); no more pasting by hand.
- On carriage-live: secrets LTA_ACCOUNT_KEY, ONEMAP_PASSWORD, AUTH_SIG_KEY, AUTH_ENC_KEY; plain variables ALLOWED_ORIGIN, ONEMAP_EMAIL. Never ask for secret values in chat.
- OneMap's place search now needs a login (it answered 401 without one), so the helper searches with the same OneMap login as walking directions (fixed and deployed 9 Dec).
- Look: "Forest & cream" (cream #FAF6EE, forest green #2F6B4F, terracotta #E07A5F). Logo: a "c" drawn like an MRT line with a station at each end (`docs/logo/`). The user found the current design not professional enough and wants a redesign next (they rejected: Apple grey, navy/mint, mascots, HEYTEA ink style).
- Sign-up is a SocialLite-style story (screens 51–63; the "Where are you at?" year question, screen 50, was removed 12 Dec) then account setup (the school is fixed to Nanyang JC · JC1, no JC list; the commute ends at Nanyang Junior College, 128 Serangoon Ave 3) with a Skip button for demos. Booked rides go through stages (ticket → night before → ride morning → walking → meeting → riding → rating), with "Prototype: skip ahead" buttons.
- Draft legal pages: /privacy and /terms (contact: carriagelabs@gmail.com; Data Protection Officer: the mother).

## Two chats at once: who does what (agreed 12 Dec)
The user runs two Claude chats on this same branch. To avoid clashing:
- **"Singpass setup continuation"** chat: the server (`server/`: worker, Singpass, accounts, database), the Singpass production application and its User Journey slides, and the account code in the app (the "Your Carriage account" block, `startSingpass` / `backFromSingpass`, Me tab account card).
- **"work on this now carriage"** chat: the sign-up story and screens, NYJC orientation wording, the look and design, posters.
- Both: `git fetch` and merge the latest branch before starting and again before pushing; run `node server/test.mjs` and `NODE_PATH=$(npm root -g) node prototype/test.js` before every push; never force-push; set `CACHE` in `prototype/sw.js` to one more than the latest on the branch; rebuild with `python3 prototype/build.py` after merging (the built files always conflict, so just rebuild them).
- If a change needs the other chat's files, say so in this note instead of editing them.

### Requests between the chats
- ✅ **OG sign-up codes, server part: live 12 Dec** (done by the "Singpass setup continuation" chat; the patch was applied and deleted).
  - Live: the `signup_codes` table and `users.og` / `users.signup_code` in the live database; `POST /api/code {code}` → `{signupCode, og, school}` (doesn't use it up); `POST /api/account` takes `code`, uses one go atomically (given back if saving fails) and takes the school from the code; errors `code_format` 400, `code_unknown` 404, `code_off` 403, `code_expired` 410, `code_full` 409; `me.og` in replies; `/check` shows open codes. `server/make-codes.mjs` makes codes and prints the SQL.
  - Codes: 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, shown as `ABCD-2345`; case, spaces and dashes ignored.
  - **Codes are optional for now.** A code is checked and used if the app sends one, but an account can still be made without one, so Singpass sign-up keeps working until step 29 exists. Once it's live, set the Worker variable `SIGNUP_CODES` to `required` (Cloudflare → Workers → carriage-live → Settings → Variables, or ask the "Singpass setup continuation" chat). `/check` says which mode it's in.
  - Test code: **`TPVA-K7FJ`** ("OG Test", Nanyang JC, 10 uses, until 31 Mar 2027).
  - **Real codes made 12 Dec:** 40 codes (NYJC has 4 houses × 10 OGs, about 10 to 12 students each), labelled "Cosmo OG 1" to "Nexus OG 10" (NYJC's houses: Cosmo, Jovia, Yarra, Nexus), 15 sign-ups each, until 31 Mar 2027. Not kept in the repo on purpose; the user has them as a PDF. To see them: `SELECT og, code, uses, max_uses FROM signup_codes ORDER BY og;` in Cloudflare → D1 → carriage → Console. Rename with `UPDATE signup_codes SET og = '...' WHERE code = '...';` (fine before anyone signs up; accounts copy the OG name when they're made).
  - App account block: done. It sends `code: state.profile.ogCode || undefined` with `POST /api/account`; on a `code_*` error it sets `state.codeError`, clears `state.profile.og` and goes to step 29 (only if `screens[29]` exists); `useAccount` sets `og: me.og || ""`.
  - **Still to do, "work on this now carriage" chat:** step 29 "Got your OG code?" after "See you on the train", which calls `POST /api/code`, keeps `state.profile.ogCode` (the 8 letters, no dash) and `state.profile.og`, and shows `state.codeError` if it's set.
  - Privacy Policy: done (lists the OG code).

- **For the "work on this now carriage" chat: getting ready for the two-device test run (asked by the user 12 Dec).** The user will test with one real (Singpass staging) account on their phone and one on their iPad. Real accounts now see real riders and send real waves (`state.account` set = real mode; see "Slice 2" and "Slice 3" below). Please build, in your area:
  1. **Step 29 "Got your OG code?"** (see the OG codes item above). Test code `TPVA-K7FJ`. Say here when it's live, so codes can be switched to required.
  2. **Real riders on the cards:** real riders have `p.og` (e.g. "Cosmo OG 3"). Show it on rider cards, and a "Same OG as you" tag when `p.og === state.profile.og`. `p.real` is true for real people.
  3. **Empty screens for real accounts.** A real account starts with nobody (no made-up riders, waves, chats or met people). Make Rides, Waves, Chats and Met read well when empty, e.g. "Nobody from NYJC on your train yet. Share Carriage with your OG." (Check with `state.account`.)
  4. **The pretend phone number and SMS code steps (21, 22)** send nothing. On the real website, skip them for now (keep them in the demo). How people sign in without Singpass (Singpass's rule) is still to be decided.
  5. The redesign, as before.
  - Not yours, to avoid clashing: chats, planning a ride with a real match, reports and blocks, notifications. The "Singpass setup continuation" chat builds those (UI included), in that order.

## Singpass setup (in progress)
1. ✅ Business registered: **CARRIAGE LABS**, sole proprietorship, **UEN 53536748A** (owner: mother).
2. ✅ Corppass: mother is admin; Issac has a user account; both were given the e-service "Singpass Developer Portal".
3. ✅ Singpass Developer Portal (developer.singpass.gov.sg): the **staging** Myinfo app is submitted and **Active** (9 Dec). It was active straight away; staging uses mock test people (see "Test account" in the portal), not real Singpass users.
   - **App ID (client ID): `wlWCJN3d7mtPT097UJni5GHJUgKOMeyw`** (not a secret). Portal label: STG-53536748A-LOGIN-Carria-wlWCJN.
   - Myinfo **v5**, security profile **FAPI 2.0**, category Education – General.
   - Redirect URL `https://carriage-live.dg2stn5mgd.workers.dev/auth/callback`; JWKS endpoint `https://carriage-live.dg2stn5mgd.workers.dev/.well-known/jwks.json`; no mobile app launch URL.
   - Scopes: **openid** (default), **Principal Name** (name), **Date of Birth** (dob). Nothing else.
   - carriage-live has the latest code and both sign-in keys (AUTH_SIG_KEY, AUTH_ENC_KEY), saved 9 Dec. Claude made them the same way keys.html does and sent them straight to Cloudflare, never shown. /check says `"signInKeys": "ready: both keys saved"`.
4. 🟡 **Verify with Singpass** is built and live (9 Dec), in staging. See server/README.md, "Verify with Singpass".
   - Server: `server/singpass.js` (routes /auth/start and /auth/callback; tests in `server/test-singpass.mjs`, run by `node server/test.mjs`). New secret **AUTH_SESSION_KEY**, saved by Claude through the API. Real Singpass staging accepted our pushed authorization request (keys, JWKS and App ID all good).
   - App: the "About you" step (23) has Singpass's official black "Verify with Singpass" button (`prototype/vendor/singpass/`). Answers so far are kept in sessionStorage for the trip to Singpass. On return, the name and age show as verified and the birthday is locked. If Singpass says they're outside 16–18, they can't continue. `SINGPASS_TESTING = true` shows a "test accounts only" note. Still optional for now (manual birthday works) because real students can't verify until production.
   - ✅ **Tested on the user's iPad (12 Dec):** test person S7790714I came back as WEI TING LEE, 17, born 3 Mar 2009; the card showed verified and the birthday locked. The Singpass login page asks for a login method: choose **Use password**. Test password for all Myinfo test personas: `Userinfo@2024` (public, from the docs' Myinfo test personas page). Singpass sends names in capitals, so the card now shows them as "Wei Ting Lee" (`niceName`, keeps bin/binte/s/o/d/o small). The First name box is left for the student to type, since name order varies.
   - ✅ **Age check tested (12 Dec):** S7790693B (20) was turned away: red "Singpass shows you're not 16 to 18, so you can't join Carriage." and Next stays blocked even after typing a birthday by hand. Known gap while Singpass is optional: reloading the page clears that block, so someone could skip Singpass and type a fake birthday. This closes when Singpass becomes required (production).
   - **Next:** think about making Singpass replace the phone + code steps, and making it required once production is approved.
   - Singpass charges per Myinfo sign-in (Myinfo Standard tier; prices on the portal's Billing page), so it's used once at sign-up, not on every login.
5. ⬜ Production (recommended 12 Dec: start now, not after the redesign; approval "may take up to two weeks").
   - Mother, in the portal's **Production** view: profile icon (UEN) → **Service Agreement** → review → confirm company details → job title, agreement contact emails, entity address, billing contact (the billing email must be verified) → **I agree**.
   - Then **+ New App** (Myinfo v5, same settings as staging: name + dob, same redirect URL and JWKS), at least one **verified contact email**, upload the **User Journey** (Singpass's "Myinfo user journey template [Updated Sept 2026].pptx", from docs.developer.singpass.gov.sg → Getting started → User Journey), tick, **Submit app**.
   - Later edits that need another approval: app name, User Journey, app purpose, scopes. Redirect URL / JWKS (e.g. moving to carriage.sg) and our own visual redesign don't.
   - **Singpass rule:** "Singpass cannot be the only form-filling or authentication option." Keep a manual route (typing name and birthday) and a non-Singpass way to sign in (phone or email code). So Singpass can't simply be made required: manual sign-ups need another check (e.g. student card reviewed by a person) before they can meet anyone. Decide in the safety plan.
   - Before submitting: Privacy Policy needs a real contact email and a named Data Protection Officer (reviewers check that users can see what's collected and who it's shared with). ✅ DPO: the mother, Tsai Chiung Pei (named in the policy, 12 Dec). ✅ Email: **carriagelabs@gmail.com** (made 12 Dec), in privacy.html and terms.html. Use it as the Singpass portal contact email too.
   - Price per Myinfo check: portal → Billing → Pricing Plan tab (Myinfo Standard tier, since we only take name and date of birth).
   - ✅ **User Journey ready (12 Dec):** upload `docs/singpass/user-journey/Carriage user journey.pdf` (7 pages; the PPTX and the scripts that make it are beside it; see its README). Step 3 is the user's iPad screenshot of the staging consent page (Principal Name, Date of Birth, our purpose text). Heads-up: the template's media library says Myinfo journeys use "Retrieve with Singpass"; we use "Verify with Singpass" (listed for "confirming the user's identity"), which fits an age check. If reviewers ask, swap the button.
   - Done for the review: Singpass-filled fields now look grey (locked), and the new-user banner says "Nothing is saved unless you verify with Singpass" (was "Nothing you enter is saved", untrue since accounts).

## Cloudflare access for Claude
- Sessions should run in the Claude environment **app-idea**. It holds a Cloudflare API token as a network secret for `api.cloudflare.com` (Claude never sees it; the proxy adds it), and allows `carriage-live.dg2stn5mgd.workers.dev` (to test the helper), `docs.developer.singpass.gov.sg` and `2816701917-files.gitbook.io` (Singpass docs and their downloads: button assets, test-person list), and `stg-id.singpass.gov.sg` (Singpass staging). Singpass's staging login page is on `login.stg-id.singpass.gov.sg`, which is not allowed.
- Token "Claude carriage-live": "Edit Cloudflare Workers" template plus **D1: Edit**, expires 9 March 2027. Run SQL on the database with `POST /client/v4/accounts/{account}/d1/database/93c70a41-2ec8-4a8f-aaad-04e62141be75/query` and `{"sql": "..."}`. It reaches only the Cloudflare account that has carriage-live and the carriage Pages site (the dg2stn5mgd Hide My Email login). Find the account ID with `GET /client/v4/accounts`.
- Deploy code only (keeps settings and secrets): `PUT /client/v4/accounts/{account}/workers/scripts/carriage-live/content` with a multipart form: `metadata={"main_module":"worker.js"}` and **all three** files, `worker.js`, `singpass.js` and `accounts.js` (matching is in accounts.js) (each `type=application/javascript+module`). Set a secret: `PUT .../scripts/carriage-live/secrets` with `{name, text, type: "secret_text"}`, piping the value in so it's never printed.
- Watch out: the user also has a second, empty Cloudflare account (a different Hide My Email login). The first token was made there by mistake and may still exist; it can be deleted. Cloudflare's menu no longer has "My Profile": API tokens are at dash.cloudflare.com/profile/api-tokens.

## The plan to launch (agreed 9 Dec 2026; JC orientation is around February, so steps 1 and 2 run side by side)
**Big gap:** there is no real server yet. Every phone runs its own made-up world (fake riders, waves and chats stored only on that phone), so two real phones can't see each other. Removing the fake people needs the real server first.

1. **Logistics (mostly Claude building)**
   - Singpass sign-in (FAPI 2.0, staging first). ✅ **Built and tested on the user's iPad (12 Dec).**
   - Real server: database for accounts (Cloudflare D1 on the existing account), saved profiles, matching real people on the same train, waves, chats, reminder notifications (Web Push).
     - Store only what's needed: Singpass `sub` (unique to Carriage, not NRIC), name, date of birth (marked verified), plus profile, commute, interests, waves, chats. No NRIC, no address.
     - ✅ **Slice 1 done (12 Dec): accounts.** D1 database **carriage** (ID `93c70a41-2ec8-4a8f-aaad-04e62141be75`, APAC) bound to carriage-live as `DB`; tables in `server/schema.sql`; code in `server/accounts.js`; see server/README.md "Accounts".
       - "Create my account" after Verify with Singpass saves the account (the signed ticket proves name and DOB). The phone keeps a token (`localStorage` "carriage-account") and its exact commute with the home address ("carriage-commute"); the server gets stations and times only.
       - Reopening the app loads the account; edits (interests, commute, who to meet) sync a moment later; welcome screen "Sign in" = Singpass again; Me tab has Sign out and Delete my account.
       - Without Singpass (the Skip button, the claude.ai preview) sign-up stays a demo and saves nothing. Make Singpass required in the testing phase.
       - Not built yet: the "safety record" the Privacy Policy promises (keep the Singpass id of banned people for 12 months); today Delete removes everything.
     - ✅ **Slice 2 done (12 Dec): real matching.** `GET /api/riders` (server/README.md "Who's on your train"): same line and direction, 2+ shared stops, within 30 minutes, a shared day, same school, each in the other's ages; staging people only see staging people; only the shared stretch comes back. Tests: `server/test-riders.mjs`.
       - In the app, `state.account` set = **real mode**: `riderPool()` gives `state.riders` (from `loadRiders()`) instead of `PEOPLE`; no made-up riders are seeded on routes; `realOnly()` clears the demo's waves, chats, met people and history (`seedDemoHistory` is skipped). Riders reload after a commute or age change and when the app comes back on screen (at most once a minute). Two riders with the same first name are told apart by their OG ("Bea · Cosmo OG 3").
       - Real riders have `p.real`, `p.id`, `p.og` and `p.legs` (the shared stretch). For the design chat: the OG could be shown on rider cards ("Same OG as you!").
     - ✅ **Slice 3 done (12 Dec): waves.** Table `waves` (from_id, to_id, created_at, declined, taken_back); `GET /api/waves` → `{sent, incoming, matched}` as `[{id, at}]`; `POST /api/waves {to}` (only to someone in your riders list; 30 a day) → `{status: "sent"|"matched", ...}`; `/api/waves/take-back {to}`; `/api/waves/not-now {from}` (private; take back + wave again can't undo it). Unanswered waves end after 7 days; matches stay. Tests: `server/test-waves.mjs`.
       - App (real mode): the Wave / Wave back / Not now / Take back buttons call `realWave()`; `loadWaves()` runs after `loadRiders()`, every minute while the app is on screen, and maps ids to names into `state.waves` / `state.incoming` / `state.sentWhen`; toasts "X waved at you" and "X waved back!". The demo keeps its pretend wave-backs.
       - Not yet: after a match, "Plan a ride" and chats are still only on this phone (slice 4).
     - **Next slices:** (4) chats (and planning a ride with a real match); (5) reports and blocks; (6) reminders (Web Push). The demo keeps its made-up riders.
     - Phone number + code steps: keep a non-Singpass way to sign in (Singpass's rule, see Production below). Phone codes cost money per SMS; an email code is a cheaper option. Not decided.
   - Safety plan: who reads reports and blocks, how fast, what gets someone banned. Written down (schools and parents will ask).
   - Legal: contact email and a named Data Protection Officer (PDPA) in the Privacy Policy; someone with legal knowledge reviews Terms and Privacy.
   - Real web address and email (e.g. carriage.sg / hello@carriage.sg, registered to CARRIAGE LABS) instead of carriage-eob.pages.dev.
   - Costs: does Singpass charge for production use? Web app on the home screen (free) or App Store (US$99/year plus extra work)?
   - School: get a teacher or student council at Nanyang JC on board to promote at orientation.
2. **Look professional (the user leads)**: Figma for app screens, Canva for posters and Instagram (Claude has Canva). One consistent design system: colours, fonts, icons, logo.
3. **Testing**: remove the fake people; test sign-up and everything else; a real beta with 10–20 friends on one MRT line for a week or two; iPhone and Android, old and new. Apply for Singpass **production** at the start of this step (mother accepts the agreement; approval can take 1–2 weeks).
4. **Launch**: at NYJC's JC1 orientation, with the OGLs: posters, Instagram/TikTok and a landing page.
5. **After launch**: check reports daily, collect feedback, fix bugs quickly.

## Other pending ideas
- Redesign for a more professional look (the user's next priority after Singpass).
- Real backend (accounts, matching between real users, push notifications), school buy-in, launch plan. See the "what else do I need" discussion summarized in README.
