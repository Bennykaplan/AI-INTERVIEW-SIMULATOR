# What we still need from the human side

Everything below needs an account, a credential, or a decision that an agent cannot make.
Work top to bottom: the first two unblock the rest.

## 0. Decisions locked

Settled. Do not reopen without a reason written next to it.

| # | Decision | Why |
| --- | --- | --- |
| D1 | **Host: Render**, Web Service (not a Static Site), `runtime: node` | Our app is a long-running `node:http` server, not serverless functions. Netlify/Vercel would force a rewrite and lose the server. |
| D2 | **Database: Supabase Postgres**, reached with `pg` over `DATABASE_URL` | Chosen by the human. Beanstalk-book used Render's own Postgres and hit its ~30-day free expiry; Supabase's free tier does not expire. |
| D3 | **Supabase connection: the Supavisor session pooler** (host `*.pooler.supabase.com`), not the direct `db.*.supabase.co` line | Supabase's direct connection went IPv6-only on new projects and Render has no IPv6 egress; the pooler is IPv4. **Verify when the project exists** — if the direct line connects from Render, use it and amend this row. Rewrite the SQLite-flavoured schema for Postgres and drop `node:sqlite`. |
| D4 | **Local dev database: PGlite** (`@electric-sql/pglite`, writes `.localdb/`), same SQL as production | One code path, no local Postgres install, no drift. Copied from beanstalk-book `db.js`. |
| D5 | **Audio: keep it**, in a **private Supabase Storage bucket**, served by short-lived signed URLs | Required by H2/T1 (playback per answer) and it is the one deliverable that cannot be faked. A private bucket keeps P1/P2 intact. |
| D6 | **Sign-in: Google ID token verified against Google's JWKS, client ID only.** No client secret, no code exchange | Fewer moving parts and no secret to hold. Beanstalk-book's code flow works but needs `GOOGLE_CLIENT_SECRET` for no gain here. |
| D7 | **Dev password sign-in stays, but gated on `!process.env.RENDER`** | The current guard (`|| !process.env.NODE_ENV`) switches it ON when `NODE_ENV` is unset, which would ship a password login to reviewers. Copied from beanstalk-book `auth.js:7`. |
| D8 | **Sessions stay in the database table**, now in Postgres | Revocable and per-device. Beanstalk's stateless HMAC cookie can only be revoked by rotating the secret. |
| D9 | **Missing `DATABASE_URL` must throw on Render.** No `SESSION_SECRET` is needed | Writing to Render's disk fails silently on the next restart. Copied from beanstalk-book `db.js:133`. Beanstalk needed a secret because its cookie is signed; ours is an opaque random token in the database (D8), so there is nothing to sign. |
| D10 | **No migration of existing `localStorage` interviews** | Two-browser-tab users lose old practice runs. Stated in the README instead. |
| D11 | **Daily cap is enforced server-side, per account, 3/day** | A3 stops being clearable by wiping site data. |
| D12 | **`/healthz` + `render.yaml`** commit the deploy (env vars `sync: false`, session secret generated) | Otherwise the deploy lives in someone's memory. |
| D13 | **Node pinned to 22** via `NODE_VERSION` | Matches local 22.23.4. |
| D14 | **Recording/privacy notice accepted once, at first sign-in**, stored in `accounts.notice_accepted_at` | A4. The column already exists. |
| D15 | **Export: CSV, team and instructor only** | T2, smallest thing that passes. |
| D16 | **Audio lives until the interview is deleted**; deleting the interview removes the storage object | One deletion path, no orphaned audio. |
| D17 | **One hosted LLM API, called server-side only**, for question selection, follow-ups and the coaching text. The rules engine stays as the offline fallback | The spec asks for questions that follow what the candidate actually said; rules cannot. The browser keeps its rules engine so a provider outage degrades instead of breaking. |
| D18 | **No transcription API.** Speech-to-text stays the browser's own Web Speech API | It already works, it is free, and it is the one thing a cheap API would not improve. Nothing extra to pay for or leak. |
| D19 | **Public URL: `https://interview-simulator.everchargeelectric.com`**, a Render custom domain; the `onrender.com` address stays as a second authorised origin | Decided by the human. The domain must be verified and its certificate issued before the Google client is created, or the first sign-in fails on `origin_mismatch`. |

## 1. Blocking decisions (answer these first)

- [x] **Which host?** Render — see D1. Netlify and Vercel are out.
- [x] **Live URL:** `https://interview-simulator.everchargeelectric.com` — a custom domain on the
      Render service, not the `onrender.com` address. See the next section for what that changes.
- [ ] **Render plan: free or paid?** Free spins down when idle, so a reviewer's first click waits
      through a cold start. Paid removes that for a few dollars. Custom domains work on Free, so
      this is a speed decision only.
- [ ] **Two or three Google accounts for testing.** One to own the team role, one plain user
      account, one for the "second user cannot open the first user's interview" check.

## Before you start: the service name and the domain

Decided: the app is served at **`https://interview-simulator.everchargeelectric.com`**, as a custom
domain on the Render service. Everything below assumes exactly these names:

```
service name:  interview-simulator
live URL:      https://interview-simulator.everchargeelectric.com
Render URL:    https://interview-simulator.onrender.com     (kept as a fallback address)
local URL:     http://localhost:3000
```

Three consequences, in the order they bite:

- **The domain comes before the Google client.** Google binds an OAuth client to exact origins.
  Add the custom domain in Render and get the certificate issued first (section 4), then paste the
  origins into Google (section 2). Done in the other order, the first sign-in fails with
  `origin_mismatch` and looks like a code bug.
- **List both https origins** in the client, the custom domain and the `onrender.com` one, so
  either address can sign in. A reviewer who finds the Render URL in Slack should not be locked
  out.
- **Do not rename the service or the domain afterwards.** Changing either means a new Google
  origin and a round trip through the console for nothing.

## 2. Google sign-in (only you can do this, ~15 minutes)

Without it the site keeps working, but spec rules A1/A2/A4/A5/A6 and acceptance checks 1, 2, 10
and 11 cannot pass.

**Where:** https://console.cloud.google.com — the screens are now grouped under
**Google Auth Platform** (Branding / Audience / Clients) on newer accounts, and under
**APIs & Services → OAuth consent screen** on older ones. Same settings either way.

- [ ] **Create the project:** top bar → project picker → **New project** → name it
      `interview-simulator` → Create, then make sure it is the selected project.
- [ ] **Branding / OAuth consent screen**
  - App name: `AI Interview Simulator`. User support email: your own.
  - **User type: External.** (Internal needs a Workspace domain; we have none.)
  - Scopes: leave the defaults, `openid`, `email`, `profile`. All three are **non-sensitive**, so
    there is no Google review, no verification wall, and reviewers will not see "unverified app".
    Do not add anything else — Drive or Calendar scopes would trigger a review.
- [ ] **Audience → Publishing status: push it to "In production".**
  This is the step that silently breaks submissions. In **Testing**, only emails you typed into
  "Test users" can sign in, so every peer reviewer gets *Access blocked*. Sign-in is
  non-sensitive, so publishing needs no review — press the button and confirm.
- [ ] **Clients → Create client → Application type: Web application**
  - Name: `interview-simulator-web`
  - **Authorised JavaScript origins** — add all three, exactly, no trailing slash and no path:
    ```
    https://interview-simulator.everchargeelectric.com
    https://interview-simulator.onrender.com
    http://localhost:3000
    ```
  - **Authorised redirect URIs — leave empty.** We verify the ID token in the browser and on our
    server (D6), so there is no code exchange and no callback URL. Beanstalk-book needed one
    because it used the other flow.
  - Create, then copy the **client ID** (`….apps.googleusercontent.com`).
- [ ] **Do not copy the client secret.** We have no use for it, and nothing secret belongs on this
      path. If the console insists on showing it, close the dialog.
- [ ] Send me the **client ID** in chat. It is public config that ships in the page, not a secret.

**Test it immediately** at https://oauth2.googleapis.com/tokeninfo?id_token=… or just by visiting
the app once deployed: if the button appears and a wrong-origin attempt returns
`origin_mismatch`, the origins are wrong. If it returns `Access blocked`, publishing is still on
Testing.

## 3. Database and file storage — Supabase (only you can do this, ~15 minutes)

The spec's D1/T1/P2 items need a shared store; browser storage cannot serve another person's
Team view.

- [ ] **Create the project:** https://supabase.com/dashboard → **New project**. Name
      `interview-simulator`, region **the one closest to Render's region** (Frankfurt if the
      Render service is in Frankfurt), set a database password and save it in your password
      manager — it cannot be recovered, only reset.
- [ ] **Copy the connection string:** Project Settings → **Database** → *Connection string* →
      **URI**. Use the **session pooler** tab (host `aws-…pooler.supabase.com`, port 5432), not
      the direct `db.….supabase.co` one — D3. Substitute the password when it shows `[YOUR-PASSWORD]`.
      Keep `?sslmode=require` on the end.
- [ ] **Create the audio bucket:** Storage → **New bucket** → name `answers`, **Public: off**
      (D5). Private, so a URL alone never opens someone else's audio; access is a signed URL that
      expires.
- [ ] **Copy the keys:** Project Settings → **API** → project URL, `anon` key, `service_role` key.
      The `service_role` key bypasses row-level security — it goes into Render's environment and
      nowhere else. Never in the repo, never in chat, never in a screenshot.
- [ ] **Decide row-level security:** with every query going through our server (which already
      checks `account_id`), RLS can stay **off** and the table list stays reachable by the anon
      key only if you also disable the anon key's use. Simplest safe choice: leave RLS **on** and
      add no policies, so PostgREST exposes nothing and only our server's service connection
      reads rows. Confirm in the app that a signed-in user gets only their own interviews.
- [x] **Audio is kept** (D5): record, upload to the private bucket, play back through signed URLs.
      H2 and T1 both stay.
- [ ] Send me the **team/instructor email addresses** for the role allowlist (A6). The spec wants
      this list editable without a code change, so it becomes an environment variable.

## 4. Render (deploy, ~20 minutes)

- [ ] **Connect the repo:** https://dashboard.render.com → **New → Web Service** → connect GitHub →
      `Bennykaplan/AI-INTERVIEW-SIMULATOR`.
- [ ] Settings, exactly:
  - **Name:** `interview-simulator` (the custom domain's CNAME target is derived from it)
  - **Language/Runtime:** Node · **Branch:** `main` · **Region:** pick the same region as Supabase
  - **Build command:** `npm ci` · **Start command:** `npm start`
  - **Instance type:** Free (D1 open item — see section 1). Free sleeps after ~15 min idle and the
    next visitor waits through a cold start.
  - **Health check path:** `/healthz`
- [ ] **Environment variables** (Advanced → Add env var). Values marked *dashboard only* are pasted
      in by you, never committed:

| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` (D7 — this is what turns the password login off) |
| `NODE_VERSION` | `22` (D13) |
| `DATABASE_URL` | Supabase session-pooler URI from section 3 — *dashboard only* |
| `SUPABASE_URL` | `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | the `service_role` key — *dashboard only* |
| `SUPABASE_BUCKET` | `answers` |
| `GOOGLE_CLIENT_ID` | from section 2 |
| `ANTHROPIC_API_KEY` | from section 5 — *dashboard only* |
| `MODEL_QUICK` / `MODEL_DEFAULT` | optional; default `claude-haiku-5-5` / `claude-sonnet-5-5` |
| `TEAM_EMAILS` | comma-separated, from section 3 |
| `INSTRUCTOR_EMAILS` | comma-separated, from section 3 |
| `DAILY_CAP` | `3` (D11) |

- [ ] Commit a **`render.yaml`** so the above lives in the repo and a rebuild reproduces it. The
      shape, copied from beanstalk-book and adjusted to our env names:

```yaml
services:
  - type: web
    name: interview-simulator
    runtime: node
    plan: free
    buildCommand: npm ci
    startCommand: npm start
    healthCheckPath: /healthz
    envVars:
      - key: NODE_ENV
        value: production
      - key: NODE_VERSION
        value: "22"
      - key: DATABASE_URL
        sync: false        # set the value in the dashboard, never in the repo
      - key: SUPABASE_URL
        sync: false
      - key: SUPABASE_SERVICE_KEY
        sync: false
      - key: SUPABASE_BUCKET
        value: answers
      - key: GOOGLE_CLIENT_ID
        sync: false
      - key: OPENAI_API_KEY
        sync: false
      - key: AI_MODEL
        value: gpt-5-mini
      - key: TEAM_EMAILS
        sync: false
      - key: INSTRUCTOR_EMAILS
        sync: false
      - key: DAILY_CAP
        value: "3"
    # The custom domain is not in this file: Render verifies it against DNS, so it is added in the
    # dashboard once (section 4). A Blueprint re-creating the service would need it re-added there.
```

- [ ] **Add the custom domain:** Settings → **Custom Domains** → **Add Custom Domain** →
      `interview-simulator.everchargeelectric.com`. Render then shows the target and a verification
      record. At the DNS provider that holds `everchargeelectric.com`:
  - **CNAME** — name `interview-simulator`, value exactly what Render shows (usually
    `interview-simulator.onrender.com`; copy it, do not retype it).
  - If that DNS provider also hosts the apex you may be offered an `A`/`ALIAS` record instead —
    use whatever Render's dialog asks for, nothing else.
  - Wait until Render shows the domain **Verified** and **Certificate issued**. Until then the
    window is HTTPS-invalid and the microphone is blocked by the browser, so this is not cosmetic.
- [ ] Deploy, then open `https://interview-simulator.everchargeelectric.com/healthz` — it must
      return `ok` before anything else is worth testing. Then check the same path on
      `https://interview-simulator.onrender.com/healthz`.
- [ ] **Nothing is stored on Render's disk.** No `DATA_DIR`, no mounted volume: the filesystem is
      wiped on every deploy and every wake-up. Rows live in Supabase, audio lives in Supabase
      Storage (D3/D5). If the app ever writes a file, that is a bug.
- [ ] Set **Auto-Deploy: On** so a push to `main` goes live. Redeploy is then `git push`, which is
      what section 6 relies on.

## 5. The AI API (one decision, ~10 minutes)

What it is for: the spec's tailored questions, follow-ups on what the candidate actually said, and
the coaching paragraph in the report. Today `index.html` ships a rules engine, which is why the
feedback is generic. The API replaces that **on the server** (D17).

- [x] **Pick the provider: Anthropic (Claude).** Built on branch `add-claude-ai`: `server/ai.js` and
      `server/routes/ai.js` (tailored questions, follow-ups, report coaching), every call logged in
      `ai_calls` with time and estimated cost, per-account daily limit (`AI_DAILY_CALLS`, default 120),
      and the rules engine takes over on any timeout or error. Tests: `test/ai.test.js`.
- [ ] **Get the key:** https://console.anthropic.com → Settings → API Keys → Create key. Add a little
      credit under Billing (about $5 covers a class's worth of practice).
- [ ] **Create the account and set a hard spend limit** before you create the key: billing → limits →
      a monthly ceiling you would not mind losing. This is the only guardrail that survives a bug
      in our own code.
- [ ] **Create one key**, named `interview-simulator-prod`, scoped to that project. Copy it once —
      the console will not show it again.
- [ ] **Put it in Render as `ANTHROPIC_API_KEY` (already in `render.yaml` with `sync: false`).** Never the repo, never the
      browser. The page's CSP is `default-src 'self'`, so a browser call is blocked anyway; every
      call goes through our server, where the key stays.
- [ ] **Pick the model deliberately and record it in `config.js`, not inline:** a small cheap model
      for follow-ups (one sentence out), a mid model for the report paragraph. Name it
      `AI_MODEL` so it can be swapped without a deploy of code.
- [ ] **Set the cost guardrails as env vars:** `AI_MODEL`, `AI_MAX_TOKENS`, `AI_TIMEOUT_MS`,
      `AI_CALLS_PER_INTERVIEW`. Every interview gets a fixed maximum number of calls, so cost per
      interview is bounded and predictable rather than whatever the model felt like emitting.
- [ ] **No transcription API is needed** (D18). The browser's Web Speech API already produces the
      transcript; we are not buying a second speech-to-text.

**How the app must behave when the API fails** — requirements, not decisions:

- A timeout or 5xx **falls back to the rules engine and the interview continues.** A candidate must
  never lose an answer because a provider had a bad minute.
- The fallback is recorded in the AI call log (T3) and surfaced in the report, so a reviewer is not
  told a question was tailored when it was canned.
- One retry, then fall back. No retry loops — that is how a spend limit gets tested.

**Privacy consequence, which goes in the README because A4 asks for a notice:**

- Transcript text now leaves our server for the provider. Today nothing leaves the browser. Say so
  plainly: which provider, what is sent (transcript text only — no audio, no email, no name), and
  that the audio itself stays in our own private bucket.
- If the privacy story matters more than tailored questions, this is the item to drop, and the
  rules engine is already there to fall back on. Nothing else in the build depends on it.

**Rough cost:** one call per question, at most one per follow-up, one for the report — a 7-question
interview is ≤ ~12 calls, a fraction of a cent on a small model. `DAILY_CAP=3` bounds the month
without anyone watching it.

## 6. Submission mechanics (yours, no code)

- [ ] Repo is live: https://github.com/Bennykaplan/AI-INTERVIEW-SIMULATOR
- [ ] Redeploy after any change, then re-check the live URL in a private window and on a phone.
- [ ] Post the final link in Slack `#mcon-368-ai`: project name, team members, live link.
- [ ] Update the Canvas submission with the same link.
- [ ] Peer review: at least **4 other teams**, each with a 0–5 score and a reason, in that team's
      Slack thread. Skip any submission that already has 4 responses. Early submissions get
      reviewed first, so do these as soon as our own link is up.

## 7. Things to verify by hand before you post the link

These are the checks a reviewer will run in their first two minutes.

- [ ] Open Setup and History in a fresh browser: sign-in or the landing page appears, no crash.
- [ ] Start an interview, answer with the typed fallback, press **Done answering**, finish, and
      confirm the report appears with 3 fixes and a per-answer breakdown.
- [ ] Press the report's rating row 1–5 and save; reload the page; confirm the rating is still there.
- [ ] Open **History**, click a past interview: the full report comes back.
- [ ] Delete an interview: it disappears from History; delete is two clicks by design.
- [ ] Try a 4th interview in one day: Start is disabled and shows the reset time.
- [ ] Block the microphone, then start: instructions appear and the interview does not start.
- [ ] Check the whole site on a phone (portrait), and the interview screen specifically: the mic
      button reachable, no sideways scrolling.
- [ ] Search the page source and the repo for `sk-`, `key`, `token`: nothing found.

## 8. Known gaps in this build (state them, do not hide them)

Still not implemented after this pass. They need the backend in sections 2–4:

| Spec | Gap |
| --- | --- |
| A1–A6 | No sign-in, no roles, no recording notice, no email allowlist |
| D1 | Data lives in browser storage, not a database |
| H2, T1 | No audio recording or playback |
| T1–T3 | No Team view, no export, no cross-user stats, no AI call log |
| P1, P2 | Cross-user isolation is untestable: there are no other users' records to reach |

The per-browser cap in A3 is honest but clearable: a reviewer who clears site data gets a new
allowance. Say so in the README rather than implying it is enforcement.

One more, separate from the code: **`Spec issues.md` is still written against the MVP one-liner**
and claims the spec has no privacy requirement, which the v1 spec contradicts outright. It is a
graded deliverable and needs the rewrite described in section 9 below before submission.

## 9. What I (the agent) do next, in order

Step 0 needs no credentials and can start now. Steps 3+ are gated on the client ID and
`DATABASE_URL` from sections 2 and 3.

0. **Fix the red tests first.** `npm test` is broken (`node --test test/` resolves a directory:
   `Cannot find module …/test`) — change it to `node --test test/*.test.js`. Then three failures:
   `/api/me` answers 200 to a signed-out caller (the serious one — either test state leaking or a
   real hole), the ownership test does a GET with a body (test bug), team export returns 500.
   Nothing above is worth deploying until these pass.
1. **Copy the beanstalk guards.** `server/config.js`: `allowDevSignin` becomes
   `process.env.ALLOW_DEV_SIGNIN === '1' && !process.env.RENDER` (D7); `server/db.js` throws when
   `RENDER` is set and `DATABASE_URL` is missing (D9); add `/healthz` to `server/index.js` (D12);
   add `server/log.js` with beanstalk's one-JSON-line-per-event logger and the quiet-path filter.
2. **Rewrite `Spec issues.md`** against the real v1 spec, and rewrite the README (live URL, per-spec
   have/not-have table, and the honest note that the daily cap is now server-side).
3. **Database swap.** `server/db.js` from `node:sqlite` to `pg` + PGlite-else-`DATABASE_URL` (D3/D4),
   run with no `DATABASE_URL` locally. The schema ports with four changes: `INTEGER PRIMARY KEY
   AUTOINCREMENT` → `GENERATED ALWAYS AS IDENTITY`, `datetime('now', '+N days')` →
   `now() + interval`, `COLLATE NOCASE` → a lowercased unique index on `email`, and `TEXT`
   timestamps → `TIMESTAMPTZ`. Keep `CREATE TABLE IF NOT EXISTS` + `ALTER TABLE … ADD COLUMN IF NOT
   EXISTS` so startup migrates (beanstalk's `db.js` pattern).
4. **Sign-in and roles.** `server/auth.js` already verifies the Google ID token against Google's
   JWKS — keep it. Add the D14 notice-acceptance write to `accounts.notice_accepted_at` and the
   `roleFor()` allowlist that reads `TEAM_EMAILS`/`INSTRUCTOR_EMAILS` (already in `config.js`).
5. **Audio (D5/D16).** New `server/storage.js` wrapping Supabase Storage: `upload(key, body,
   contentType)` and `signedUrl(key, seconds)` with the `service_role` key. Endpoints
   `POST /api/interviews/:id/turns/:n/audio` and `GET …/audio` on the existing `interviews.js`
   routes; deleting an interview deletes the object first.
6. **Team view and export (D15).** Fix the 500 in `server/routes/team.js` (step 0), then add
   `GET /api/team/interviews` and `GET /api/team/export.csv`, staff roles only, no audio, ids and
   scores only.
7. **AI call log (T3) and the API client.** One `log()` line per model call — provider, model,
   outcome, ms, token counts, user id, interview id, **never transcript text**. New
   `server/ai.js`: builds the prompt, calls the provider, one retry, timeout, falls back to the rules
   engine and marks the result `source: 'rules'`.
8. **Wire the API into the interview flow.** Question selection and follow-ups in
   `server/routes/interviews.js`, the coaching paragraph into the report. The rules engine in
   `index.html` stays as the fallback path, so the two must agree on the report's shape.
9. **Mobile pass** at 390 px on Setup, Interview, Report, History, Team.
10. **Then section 7 by hand**, on the deployed URL, in a private window and on a phone.

## 10. Order of operations, at a glance

```
now       → fix tests (step 0) + guards (step 1)        no credentials needed
section 1 → plan, 3 Google accounts                     you
section 3 → Supabase URL + pooler URI + bucket + keys   you
section 5 → API account, spend limit, one key           you, independent of the rest
section 4 → Render service + domain + DNS + env vars    depends on 3 and 5; do this BEFORE 2
section 2 → Google client ID, 3 origins                 depends on the domain resolving
step 3-8  → database, sign-in, audio, team, log, AI     depends on all of it
section 7 → the hand checklist on the live URL          last, before Slack
```
