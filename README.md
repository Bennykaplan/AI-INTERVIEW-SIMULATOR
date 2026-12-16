# AI Interview Simulator

Practice a behavioral interview out loud, then get a specific feedback report.

**Live site:** https://interview-simulator.everchargeelectric.com

Built for MCON 368 from the class spec ("AI Interview Simulator — v1 Spec", based on the MVP by
Ari Gross and Avi Maltz). Where the spec is wrong or contradicts itself, see
[`Spec issues.md`](Spec%20issues.md).

## How to use it

1. **Sign in with Google.** Any Google account works. On your first visit, read and accept the
   recording notice.
2. **Set up.** Optionally type a target role ("Software intern"). Pick **Short** (3 questions) or
   **Standard** (5), and press **Test microphone** to see your words appear. Setup shows how many
   of today's 3 interviews you have left.
3. **Interview by voice.** The interviewer reads each question aloud and shows it as text. Answer
   out loud. Pausing to think is fine: your turn ends **only** when you press **Done answering**,
   or at the 3-minute limit (you're warned at 2:30). After each answer the interviewer asks one or
   two follow-ups about something you actually said. Press **End and get feedback** at any time.
4. **Read the report.** It leads with the **top 3 things to fix**, each pointing to a specific
   answer. Then every answer gets a note that quotes you, plus the four measures:

   | Measure | What it is | Flagged when |
   | --- | --- | --- |
   | Filler words | "um", "uh", "like", "you know", "I mean", "sort of", "kind of", "basically" | More than 5 per minute |
   | Answer length | First word to *Done answering* | Under 30 s or over 2 min |
   | Rambling | Repeats a point, or never reaches a result | Quoted where it happens |
   | Time to start | End of the question to your first word | Over 10 s |

   Rate the report 1–5 (with an optional comment); the rating is saved.
5. **History.** Every interview is saved: reopen it for the full transcript, the audio of each
   answer, and the report. Deleting removes it from *your* History (the team keeps its copy, as the
   notice says).

**Team view** (team and instructor accounts only) lists every interview, including failed ones and
ones users deleted. Each opens with transcript, audio, report, rating and AI call log. It also shows
summary stats (started, completed, failed, average rating, average AI cost) and has a one-click
export of everything except audio.

## Requirements

- A microphone, and a current **Chrome, Edge or Safari on a laptop or desktop**. Firefox has no
  speech recognition; the Setup screen says so before you start.
- The interview won't start without a working microphone. If it's blocked, the page tells you how
  to allow it.

## How it's built

| Part | What |
| --- | --- |
| Server | Node 22, plain `node:http`, one service serving the page and the API (`server/`) |
| Database | Postgres: **Supabase** in production; PGlite (embedded Postgres) for local dev and tests |
| Audio | A **private** Supabase Storage bucket; played back only through the app after an ownership check |
| Sign-in | Google ID token verified on the server against Google's keys. Server-side sessions |
| AI | Anthropic **Claude**, server-side only: tailored questions, follow-ups, coaching notes. A built-in rules engine takes over if Claude is slow or down |
| Speech-to-text | The browser's own Web Speech API |
| Analysis | `public/analyzer.js`: the four measures, scoring and fixes, as pure functions |

Rules enforced on the **server**, not just the page: the 3-per-day cap (failed interviews don't
count; deleted ones do), the recording notice before any interview, owner-only access to every
interview and recording, and staff-only Team view.

## Running it locally

```bash
npm ci
npm run dev        # http://localhost:3000 — email + password sign-in for development, data in .localdb/
npm test           # API and AI tests on an in-memory Postgres
node test/ui.smoke.mjs http://localhost:3000   # 37 end-to-end checks in a real Chrome (server must be running)
```

Sign in locally with any email and an 8+ character password; use `team@example.com` to see the
Team tab. Password sign-in is impossible on Render: it is switched off in code whenever the
`RENDER` environment variable is present.

Deployment: [`DEPLOY.md`](DEPLOY.md).

## Privacy

- No API key or secret is in the page or the repository. Keys live only in the host's environment.
- Your audio and transcript are stored in this app's database and private storage. The team and
  instructor can review them (A4).
- Transcript text is sent to Anthropic's Claude to write follow-ups and coaching. Audio is never
  sent to Claude.
- Speech-to-text is done by your browser. In Chrome and Edge, the browser sends audio to its own
  speech service. That's the browser's behavior, not this app's.
- All traffic is HTTPS.
