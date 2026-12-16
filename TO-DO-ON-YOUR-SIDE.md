# What only you can do

Everything here needs your accounts. The code is done. Work top to bottom; total ≈ 1 hour.
**Never paste a secret (password, key, connection string) into chat, the repo or a screenshot.**
Secrets go only into Render's Environment page.

Keep a scratch note open and collect these as you go:

```
DATABASE_URL          = (secret)  from step 1
SUPABASE_URL          =           from step 1
SUPABASE_SERVICE_KEY  = (secret)  from step 1
ANTHROPIC_API_KEY     = (secret)  from step 2
GOOGLE_CLIENT_ID      =           from step 3
TEAM_EMAILS           =           your email (and your partner's), comma-separated
INSTRUCTOR_EMAILS     =           the instructor's email, if you want them to have Team view
```

## 1. Supabase: database and audio storage (~10 min)

1. Go to https://supabase.com/dashboard and sign in (GitHub sign-in is fine).
2. Click **New project**.
   - Name: `interview-simulator`
   - Database password: click **Generate a password**, then **copy it into your note now**. It
     can't be shown again.
   - Region: **East US (Ohio)**, the same region as Render.
   - Click **Create new project** and wait about 2 minutes until it's ready.
3. **Connection string.** Click **Connect** in the top bar → **Connection String** tab → Type
   **URI** → choose **Session pooler**. The host looks like `aws-0-us-east-2.pooler.supabase.com`,
   port `5432`. Copy it, replace `[YOUR-PASSWORD]` with the password from step 2, and save it as
   **DATABASE_URL**.
   - Not the "Direct connection" string: Render can't reach it.
   - If your password has `@`, `#`, `/` or `:` in it, reset it to one with only letters and
     numbers (Project Settings → Database → Reset password).
4. **Audio bucket.** Left sidebar → **Storage** → **New bucket**.
   - Name: `answers` (exactly)
   - **Public bucket: OFF**
   - Click **Save**.
5. **Keys.** Left sidebar → **Project Settings** (gear) → **API Keys**.
   - Copy the **Project URL** (`https://xxxx.supabase.co`) and save it as **SUPABASE_URL**. If
     you don't see it here, it's under Project Settings → **Data API**.
   - Under **Legacy API keys**, reveal and copy **service_role** and save it as
     **SUPABASE_SERVICE_KEY**. If you only see the new keys, copy the **Secret key**
     (`sb_secret_…`) instead; the app accepts either.
   - Don't use the `anon` or publishable key.

You don't need to create any tables. The app creates them on first start.

## 2. Anthropic: the Claude key (~5 min)

1. Go to https://console.anthropic.com and sign in.
2. **Settings → Billing**: add **$5** of credit. This covers well over a hundred practice
   interviews.
3. **Settings → Limits**: set a **monthly spend limit** of $10, so a bug can never cost more.
4. **Settings → API Keys → Create Key**, named `interview-simulator`. Copy it **now** (it's shown
   once) and save it as **ANTHROPIC_API_KEY**.

## 3. Google sign-in (~15 min)

1. Go to https://console.cloud.google.com. Top bar → project picker → **New project** → name
   `interview-simulator` → **Create**. Make sure it's the selected project afterwards.
2. Open the menu → **Google Auth Platform** (on older accounts: **APIs & Services → OAuth consent
   screen**) → **Get started**.
   - App name: `AI Interview Simulator`
   - User support email: your email
   - Audience: **External**
   - Contact email: your email
   - Agree and click **Create**.
3. **Audience** → under Publishing status, click **Publish app** → **Confirm**. It must say **In
   production**. If it stays in "Testing", every classmate gets "Access blocked".
   - Don't add any scopes. The defaults (email, profile) need no Google review.
4. **Clients** → **Create client**.
   - Application type: **Web application**
   - Name: `interview-simulator-web`
   - **Authorized JavaScript origins**: add these, exactly, with no trailing slash:
     ```
     https://interview-simulator.everchargeelectric.com
     http://localhost:3000
     ```
     (You'll add your `onrender.com` address here too in step 4.)
   - **Authorized redirect URIs**: leave empty.
   - Click **Create**. Copy the **Client ID** (`….apps.googleusercontent.com`) and save it as
     **GOOGLE_CLIENT_ID**. You don't need the client secret.

## 4. Render: put it on the internet (~15 min)

1. Go to https://dashboard.render.com and sign in with GitHub. Give Render access to the
   `AI-INTERVIEW-SIMULATOR` repo when it asks.
2. **New → Blueprint** → pick `Bennykaplan/AI-INTERVIEW-SIMULATOR` → branch `main`. Render reads
   `render.yaml` and shows one web service, `interview-simulator`, on the **Free** plan.
3. It asks for the values marked secret. Paste them from your note:
   `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_ID`,
   `TEAM_EMAILS`, `INSTRUCTOR_EMAILS`. If you have no instructor email yet, put your own and change
   it later.
4. Click **Apply** and wait for the deploy to show **Live** (3–5 minutes).
   - If it fails, open **Logs**. `DATABASE_URL is not set` or `SUPABASE_URL … must be set` means a
     value is missing; fix it under **Environment** and click **Manual Deploy**.
5. Copy the service's address at the top (like `https://interview-simulator-abcd.onrender.com`)
   and open `/healthz` on it. You should see `"db":"ok"`, `"dbKind":"postgres"`,
   `"storage":"supabase"`, `"ai":true`, `"signIn":"google"`.
6. Go back to Google (step 3.4) → your client → add that `https://….onrender.com` address as a
   third **Authorized JavaScript origin** → **Save**.

## 5. Your domain (~10 min, plus DNS wait)

1. In Render, open the service → **Settings** → **Custom Domains** → **Add Custom Domain** →
   `interview-simulator.everchargeelectric.com` → **Save**.
2. Render shows a **CNAME** target (your `….onrender.com` host). Log in to wherever
   `everchargeelectric.com`'s DNS is managed (GoDaddy, Namecheap, Cloudflare, Google Domains/
   Squarespace…) and add:
   - Type: **CNAME**
   - Name/Host: `interview-simulator`
   - Value/Target: the host Render showed, e.g. `interview-simulator-abcd.onrender.com`
   - On Cloudflare: set the proxy to **DNS only** (grey cloud).
3. Back in Render, click **Verify**. Wait until it shows **Verified** and **Certificate Issued**.
   This takes anywhere from a few minutes to an hour.
4. Open https://interview-simulator.everchargeelectric.com/healthz. It must return the same JSON
   as step 4.5.

**If the domain isn't ready in time for the deadline, submit the `onrender.com` address.** It works
the same (it's in the Google origins), and you can switch the link later.

## 6. Keep it awake (optional, 3 min, recommended)

The free plan sleeps after 15 idle minutes, and the next visitor waits about a minute. Make a free
account at https://cron-job.org → **Create cronjob** → URL `https://<your address>/healthz` → every
**10 minutes** → Save.

## 7. Check it yourself before posting (~10 min)

Use Chrome on a laptop, in a private window:

- [ ] Open the site. The sign-in page shows. Open `/history` directly: still the sign-in page.
- [ ] Sign in with a Google account that is **not** in TEAM_EMAILS (a second Gmail). Team accounts
      can't delete and have no daily cap, so the user checks need an ordinary account. The
      recording notice appears, and **Accept and continue** stays disabled until you tick the box.
- [ ] Setup → **Test microphone** → your words appear.
- [ ] Start a **Short** interview and answer each question out loud. Mention a name or a number
      once; a follow-up should refer to it. Stay silent for 15 seconds mid-answer, then continue:
      the turn doesn't end.
- [ ] The report appears with exactly 3 fixes, a quoted note per answer and the four measures.
      Rate it.
- [ ] Sign out, sign in, History → open it: transcript, audio playback and report are there.
- [ ] Delete it from History (two clicks): it's gone.
- [ ] In another browser or private window, sign in with your **team** email and open the **Team**
      tab: that interview is listed, marked deleted, and opens with its AI call log. Click
      **Export all without audio**: a file downloads.
- [ ] Back on the ordinary account, start interviews until Start greys out: after 3 in one day,
      it shows when it unlocks.
- [ ] Open the site on your phone: the pages fit the screen.

## 8. Submit (by 11:59 PM tonight)

- [ ] Slack **#mcon-368-ai**: a new message with the project name (AI Interview Simulator), team
      members, and the live link.
- [ ] Canvas: submit the same link to the assignment.
- [ ] Peer review at least **4** other teams: use each site, then reply in its Slack thread with a
      score 0–5 and what contributed to it. Skip any that already have 4 replies.

## Rotating a secret later

If a key ever leaks: create a new one (Supabase → API Keys, Anthropic → API Keys), paste it into
Render → Environment, and Render redeploys automatically. Then delete the old key.
