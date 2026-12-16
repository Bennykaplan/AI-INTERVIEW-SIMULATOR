# What we still need from the human side

Everything below needs an account, a credential, or a decision that an agent cannot make.
Work top to bottom: the first two unblock the rest.

## 1. Blocking decisions (answer these first)

- [ ] **Which host?** Netlify or Vercel. Both give HTTPS (required for the microphone) and both
      run serverless functions. Pick one and stop deliberating.
- [ ] **What is the live URL of the Dec 15 submission?** Nothing in the repo records it. If peers
      are already reviewing a URL, everything we ship has to land on that same address.
- [ ] **Two or three Google accounts for testing.** One to own the team role, one plain user
      account, one for the "second user cannot open the first user's interview" check.

## 2. Google sign-in (only you can do this, ~20 minutes)

Without it the site keeps working, but spec rules A1/A2/A4/A5/A6 and acceptance checks 1, 2, 10
and 11 cannot pass.

- [ ] Google Cloud Console → new project → **APIs & Services → OAuth consent screen**
  - User type: **External**
  - Scopes: `openid`, `email`, `profile` only. These are non-sensitive, so no Google review is
    needed and peer reviewers will not see an "unverified app" wall.
  - **Publishing status must be "In production", not "Testing".** In Testing only pre-added test
    emails can sign in, which would lock every reviewer out.
- [ ] Credentials → **Create credentials → OAuth client ID → Web application**
  - Authorized JavaScript origin: the live origin, e.g. `https://your-site.netlify.app`
  - Authorized redirect URI: same host plus the callback path we agree on
- [ ] Send me the **client ID** (it is public config, not a secret — paste it in chat).
      The client *secret* is only needed if we verify tokens server-side; if so, put it in the
      host's environment variables and never in the repo.

## 3. Database and file storage (only you can do this, ~15 minutes)

The spec's D1/T1/P2 items need a shared store; browser storage cannot serve another person's
Team view.

- [ ] Create a free Postgres (Neon or the host's own Postgres add-on) and a free blob store
      (host's blob storage, Cloudflare R2, or S3). Copy the connection string and keys straight
      into the host's environment variables.
- [ ] Decide whether answer audio is kept at all. It is required by H2/T1 ("audio playback for
      each answer") and is the single most expensive item on the list. Keeping it means recording
      uploads, private signed URLs, and a playback UI. Dropping it costs two acceptance checks and
      must be stated in the README.
- [ ] Send me the **team/instructor email addresses** for the role allowlist (A6). The spec wants
      this list editable without a code change, so it becomes an environment variable.

## 4. Submission mechanics (yours, no code)

- [ ] Repo is live: https://github.com/Bennykaplan/AI-INTERVIEW-SIMULATOR
- [ ] Redeploy after any change, then re-check the live URL in a private window and on a phone.
- [ ] Post the final link in Slack `#mcon-368-ai`: project name, team members, live link.
- [ ] Update the Canvas submission with the same link.
- [ ] Peer review: at least **4 other teams**, each with a 0–5 score and a reason, in that team's
      Slack thread. Skip any submission that already has 4 responses. Early submissions get
      reviewed first, so do these as soon as our own link is up.

## 5. Things to verify by hand before you post the link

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

## 6. Known gaps in this build (state them, do not hide them)

Still not implemented after this pass. They need the backend in sections 2–3:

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
graded deliverable and needs the rewrite described in section 7 below before submission.

## 7. What I (the agent) do next, in order

1. Rewrite `Spec issues.md` against the real v1 spec.
2. README rewrite: what it does, how to use it, live URL, per-spec have/not-have table.
3. If the OAuth client ID and database land: Postgres schema → API → sign-in and roles → audio
   in private storage → Team view and export → AI call log.
4. Mobile pass on all views at 390 px.
