# Carriage: where things stand (handover for a new chat)

Last updated: 9 December 2026 (afternoon). Read this first, then README.md, before doing anything.

## About the person
- Issac, 17, JC student in Singapore (not a coder). Explain things simply, step by step, with screenshots as the main way of working together.
- His mother, **Tsai Chiung Pei**, owns the business and does anything that needs an adult (her Singpass).

## The app
- **Carriage**: helps JC students (ages 16–18 only) make friends with schoolmates who take the same MRT to school. Friends only, no dating. Launch target: JC orientation (around February), likely piloting at Nanyang JC. MRT only for now (bus routing built but switched off).
- Single-file prototype: `prototype/src/carriage.html` → run `python3 prototype/build.py` → test with `NODE_PATH=$(npm root -g) node prototype/test.js`.
- Live site (Cloudflare Pages, auto-deploys from branch `claude/app-idea-discussion-kvleg1`): https://carriage-eob.pages.dev (sign-up: /new-user). Bump `CACHE` in `prototype/sw.js` when shipping changes.
- Helper server (Cloudflare Worker "carriage-live"): https://carriage-live.dg2stn5mgd.workers.dev, code in `server/worker.js`, tests `node server/test.mjs`. Claude deploys it itself through the Cloudflare API (see "Cloudflare access for Claude" below); no more pasting by hand.
- On carriage-live: secrets LTA_ACCOUNT_KEY, ONEMAP_PASSWORD, AUTH_SIG_KEY, AUTH_ENC_KEY; plain variables ALLOWED_ORIGIN, ONEMAP_EMAIL. Never ask for secret values in chat.
- OneMap's place search now needs a login (it answered 401 without one), so the helper searches with the same OneMap login as walking directions (fixed and deployed 9 Dec).
- Look: "Forest & cream" (cream #FAF6EE, forest green #2F6B4F, terracotta #E07A5F). Logo: a "c" drawn like an MRT line with a station at each end (`docs/logo/`). The user found the current design not professional enough and wants a redesign next (they rejected: Apple grey, navy/mint, mascots, HEYTEA ink style).
- Sign-up is a SocialLite-style story (screens 50–63) then account setup with a Skip button for demos. Booked rides go through stages (ticket → night before → ride morning → walking → meeting → riding → rating), with "Prototype: skip ahead" buttons.
- Draft legal pages: /privacy and /terms (contact email still "[to be added]").

## Singpass setup (in progress)
1. ✅ Business registered: **CARRIAGE LABS**, sole proprietorship, **UEN 53536748A** (owner: mother).
2. ✅ Corppass: mother is admin; Issac has a user account; both were given the e-service "Singpass Developer Portal".
3. ✅ Singpass Developer Portal (developer.singpass.gov.sg): the **staging** Myinfo app is submitted and **Active** (9 Dec). It was active straight away; staging uses mock test people (see "Test account" in the portal), not real Singpass users.
   - **App ID (client ID): `wlWCJN3d7mtPT097UJni5GHJUgKOMeyw`** (not a secret). Portal label: STG-53536748A-LOGIN-Carria-wlWCJN.
   - Myinfo **v5**, security profile **FAPI 2.0**, category Education – General.
   - Redirect URL `https://carriage-live.dg2stn5mgd.workers.dev/auth/callback`; JWKS endpoint `https://carriage-live.dg2stn5mgd.workers.dev/.well-known/jwks.json`; no mobile app launch URL.
   - Scopes: **openid** (default), **Principal Name** (name), **Date of Birth** (dob). Nothing else.
   - carriage-live has the latest code and both sign-in keys (AUTH_SIG_KEY, AUTH_ENC_KEY), saved 9 Dec. Claude made them the same way keys.html does and sent them straight to Cloudflare, never shown. /check says `"signInKeys": "ready: both keys saved"`.
4. ⬜ Build the real "Log in with Singpass" flow (FAPI 2.0: PAR, DPoP, PKCE, private_key_jwt; decrypt JWE ID token/userinfo with AUTH_ENC_KEY) using the client ID from the portal; test with staging test accounts.
5. ⬜ Production: mother accepts the services agreement; apply once the design is polished.

## Cloudflare access for Claude
- Sessions should run in the Claude environment **app-idea**. It holds a Cloudflare API token as a network secret for `api.cloudflare.com` (Claude never sees it; the proxy adds it), and allows `carriage-live.dg2stn5mgd.workers.dev` so Claude can test the helper.
- Token "Claude carriage-live": "Edit Cloudflare Workers" template, expires 9 March 2027. It reaches only the Cloudflare account that has carriage-live and the carriage Pages site (the dg2stn5mgd Hide My Email login). Find the account ID with `GET /client/v4/accounts`.
- Deploy code only (keeps settings and secrets): `PUT /client/v4/accounts/{account}/workers/scripts/carriage-live/content` with a multipart form: `metadata={"main_module":"worker.js"}` and the file `worker.js`. Set a secret: `PUT .../scripts/carriage-live/secrets` with `{name, text, type: "secret_text"}`, piping the value in so it's never printed.
- Watch out: the user also has a second, empty Cloudflare account (a different Hide My Email login). The first token was made there by mistake and may still exist; it can be deleted. Cloudflare's menu no longer has "My Profile": API tokens are at dash.cloudflare.com/profile/api-tokens.

## Other pending ideas
- Redesign for a more professional look (the user's next priority after Singpass).
- Real backend (accounts, matching between real users, push notifications), school buy-in, launch plan. See the "what else do I need" discussion summarized in README.
