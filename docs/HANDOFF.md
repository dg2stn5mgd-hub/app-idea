# Carriage: where things stand (handover for a new chat)

Last updated: 9 December 2026. Read this first, then README.md, before doing anything.

## About the person
- Issac, 17, JC student in Singapore (not a coder). Explain things simply, step by step, with screenshots as the main way of working together.
- His mother, **Tsai Chiung Pei**, owns the business and does anything that needs an adult (her Singpass).

## The app
- **Carriage**: helps JC students (ages 16–18 only) make friends with schoolmates who take the same MRT to school. Friends only, no dating. Launch target: JC orientation (around February), likely piloting at Nanyang JC. MRT only for now (bus routing built but switched off).
- Single-file prototype: `prototype/src/carriage.html` → run `python3 prototype/build.py` → test with `NODE_PATH=$(npm root -g) node prototype/test.js`.
- Live site (Cloudflare Pages, auto-deploys from branch `claude/app-idea-discussion-kvleg1`): https://carriage-eob.pages.dev (sign-up: /new-user). Bump `CACHE` in `prototype/sw.js` when shipping changes.
- Helper server (Cloudflare Worker "carriage-live"): https://carriage-live.dg2stn5mgd.workers.dev, code in `server/worker.js`, tests `node server/test.mjs`. The user pastes new code into the Cloudflare editor by hand (or, if a Cloudflare API token is set up, Claude can deploy it).
- Secrets already in Cloudflare: LTA_ACCOUNT_KEY, ONEMAP_EMAIL, ONEMAP_PASSWORD; variable ALLOWED_ORIGIN. Never ask for secret values in chat.
- Look: "Forest & cream" (cream #FAF6EE, forest green #2F6B4F, terracotta #E07A5F). Logo: a "c" drawn like an MRT line with a station at each end (`docs/logo/`). The user found the current design not professional enough and wants a redesign next (they rejected: Apple grey, navy/mint, mascots, HEYTEA ink style).
- Sign-up is a SocialLite-style story (screens 50–63) then account setup with a Skip button for demos. Booked rides go through stages (ticket → night before → ride morning → walking → meeting → riding → rating), with "Prototype: skip ahead" buttons.
- Draft legal pages: /privacy and /terms (contact email still "[to be added]").

## Singpass setup (in progress)
1. ✅ Business registered: **CARRIAGE LABS**, sole proprietorship, **UEN 53536748A** (owner: mother).
2. ✅ Corppass: mother is admin; Issac has a user account; both were given the e-service "Singpass Developer Portal".
3. 🟡 Singpass Developer Portal (developer.singpass.gov.sg, staging): a **Myinfo** app draft is saved. Step 1 (app details) is filled in: name Carriage, logo, purpose, use-case description, Education / General, both emails verified, site URL https://carriage-eob.pages.dev.
   - **Next:** Step 2 Technical details:
     - Redirect URL `https://carriage-live.dg2stn5mgd.workers.dev/auth/callback`
     - JWKS endpoint `https://carriage-live.dg2stn5mgd.workers.dev/.well-known/jwks.json`
     - Mobile app launch URL empty
   - Before that, the worker must be updated with the latest `server/worker.js` (adds the JWKS endpoint and /auth/callback), and two secrets added: **AUTH_SIG_KEY** and **AUTH_ENC_KEY**, made on the user's own device at https://carriage-eob.pages.dev/keys.html (private keys never go through chat). /check should then say `"signInKeys": "ready: both keys saved"`.
   - Then Step 3 data scopes: only **name** and **date of birth** (maybe sex). No NRIC, no address. Then submit (approval 1–2 weeks).
4. ⬜ Build the real "Log in with Singpass" flow (FAPI 2.0: PAR, DPoP, PKCE, private_key_jwt; decrypt JWE ID token/userinfo with AUTH_ENC_KEY) using the client ID from the portal; test with staging test accounts.
5. ⬜ Production: mother accepts the services agreement; apply once the design is polished.

## Was about to happen
The user wanted Claude to do the Cloudflare steps for them. A Claude environment called **app-idea** was created for this repo (start new sessions in it). Plan: the user makes a Cloudflare API token (dash.cloudflare.com/profile/api-tokens → Create Token → "Edit Cloudflare Workers" template → Default account, All zones), then Claude asks for it with the secure credential form (host api.cloudflare.com), deploys the worker (keep existing bindings/secrets), and sets the two key secrets without printing them.

## Other pending ideas
- Redesign for a more professional look (the user's next priority after Singpass).
- Real backend (accounts, matching between real users, push notifications), school buy-in, launch plan. See the "what else do I need" discussion summarized in README.
