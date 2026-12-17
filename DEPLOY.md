# Deploying

One Node service on **Render** (free plan) serves the page and the API from the same origin. All
data lives in **Supabase**: rows in Postgres, answer audio in a private Storage bucket. Render's disk
is wiped on every restart, so nothing is stored there. The server refuses to start on Render if the
Supabase settings are missing.

```
live:   https://interview-simulator.everchargeelectric.com
render: https://<your-service>.onrender.com   (fallback address)
local:  http://localhost:3000
```

The step-by-step checklist with exact clicks is in
[`TO-DO-ON-YOUR-SIDE.md`](TO-DO-ON-YOUR-SIDE.md). This file is the reference.

## Environment variables

| Key | Value | Secret? |
| --- | --- | --- |
| `NODE_ENV` | `production` | |
| `NODE_VERSION` | `22` | |
| `DATABASE_URL` | Supabase **session pooler** URI (`postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`) | yes |
| `SUPABASE_URL` | `https://<ref>.supabase.co` | |
| `SUPABASE_SERVICE_KEY` | Supabase `service_role` key (or a new `sb_secret_…` key) | yes |
| `SUPABASE_BUCKET` | `answers` (a **private** bucket) | |
| `ANTHROPIC_API_KEY` | Claude API key | yes |
| `GOOGLE_CLIENT_ID` | `….apps.googleusercontent.com` | no (public) |
| `TEAM_EMAILS` | comma-separated emails with the Team role | |
| `INSTRUCTOR_EMAILS` | comma-separated emails with the Instructor role | |
| `DAILY_CAP` | `3` | |
| `CAP_TIMEZONE` | `America/New_York` | |

Optional: `MODEL_QUICK` (default `claude-haiku-5-5`, used for follow-ups),
`MODEL_DEFAULT` (default `claude-sonnet-5-5`, used for opening questions and coaching), `AI_DAILY_CALLS` (per account,
default 120), `ALLOW_GUEST=1` (emergency one-click guest sign-in; off by default because spec A1
says Google is the only way in).

Roles are read from the email lists on every request, so adding someone is a dashboard edit, never
a commit (A6).

## The schema

Tables are created automatically on startup (`CREATE TABLE IF NOT EXISTS`): `accounts`,
`sessions`, `interviews`, `turns`, `reports`, `ratings`, `ai_calls`. There is nothing to run in
Supabase's SQL editor.

## Checks after a deploy

```bash
curl https://interview-simulator.everchargeelectric.com/healthz
# {"ok":true,"db":"ok","dbKind":"postgres","storage":"supabase","ai":true,"uptime":12,"signIn":"google"}
```

`dbKind` must be `postgres`, `storage` must be `supabase`, and `signIn` must be `google`. If
`/healthz` returns 503 with `"db":"unreachable"`, the `DATABASE_URL` is wrong: check the password,
and that it's the **session pooler** string.

## Free-plan cold starts

Render's free plan sleeps after 15 minutes without traffic, and the next visitor waits about a
minute. To keep it awake while classmates are reviewing, create a free monitor at
https://cron-job.org (or UptimeRobot) that requests `/healthz` every 10 minutes. One always-on
service fits inside Render's free 750 hours a month.
