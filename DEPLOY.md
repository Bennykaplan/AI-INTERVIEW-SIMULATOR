# Deploying to Render

The app is one Node service: it serves the page **and** the API from the same origin. That matters
— a split front end and API on two domains would make the session cookie third-party and the
browser would throw it away. Do not put `public/` on Netlify with the API on Render.

```
live:   https://interview-simulator.everchargeelectric.com
render: https://interview-simulator.onrender.com
local:  http://localhost:3000
```

## 1. Create the service

Either import the blueprint (`render.yaml` → New → Blueprint → this repo) or create a Web Service
by hand with:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Build command | `npm ci --omit=dev` |
| Start command | `npm start` |
| Health check path | `/healthz` |
| Plan | **Starter, not Free** — a persistent disk needs a paid instance |
| Disk | name `interview-data`, mount `/var/data`, 1 GB |

Without the disk, the SQLite database and every answer recording live in the container's
temporary filesystem and vanish on the next deploy or restart. If a paid instance is not an
option, the alternative is Postgres (Supabase) plus object storage, which is a code change, not a
setting.

## 2. Environment variables

| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATA_DIR` | `/var/data` |
| `DAILY_CAP` | `3` |
| `ALLOW_DEV_SIGNIN` | `0` |
| `GOOGLE_CLIENT_ID` | from the Google console (public, not a secret) |
| `TEAM_EMAILS` | comma-separated, e.g. `you@school.edu,partner@school.edu` |
| `INSTRUCTOR_EMAILS` | comma-separated, the instructor's address |

Roles are read from those two lists on every request, so adding a classmate or the instructor is a
dashboard edit, never a commit.

## 3. Custom domain, before the Google client

1. Service → Settings → Custom Domains → add `interview-simulator.everchargeelectric.com`.
2. At the DNS provider add the CNAME Render shows you, then wait for **Certificate status:
   Issued**. Sign-in fails with `origin_mismatch` until the certificate exists and the domain is
   in the OAuth client.
3. Open both addresses' `/healthz` — each must return `{"ok":true,...}`.

## 4. Google OAuth client

The exact console values are in `TO-DO-ON-YOUR-SIDE.md` §2. Short version:

- **Authorised JavaScript origins** — all three, no trailing slash, no path:
  ```
  https://interview-simulator.everchargeelectric.com
  https://interview-simulator.onrender.com
  http://localhost:3000
  ```
- **Authorised redirect URIs — none.** The page receives a Google ID token and the server verifies
  it against Google's published keys, so there is no callback and no client secret.
- **Publishing status must be "In production."** In Testing, anyone not on the test-user list gets
  *Access blocked*.

## 5. After the first deploy

```bash
curl https://interview-simulator.everchargeelectric.com/healthz
# {"ok":true,"db":"ok","uptime":12,"signIn":"google"}
```

Then run the checklist in `TO-DO-ON-YOUR-SIDE.md` §5 by hand: sign in from a phone, run one full
interview with voice, reopen it from History, rate it, delete it, and confirm Team view shows it.

## Local development

```bash
npm ci
npm run dev            # http://localhost:3000, email + password sign-in on
npm test               # API tests over a temp database
node test/ui.smoke.mjs http://localhost:3000   # real-browser checks (needs Chrome)
```

`npm run dev` seeds no accounts: sign in with any email and an 8+ character password, and use
`team@example.com` when you want the Team tab.
