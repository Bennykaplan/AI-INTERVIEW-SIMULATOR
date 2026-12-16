# AI Interview Simulator

Practice a behavioural interview out loud, then get a specific feedback report.

**Live site:** https://interview-simulator.everchargeelectric.com
(also reachable at https://interview-simulator.onrender.com) · Host: Render · Node 22, no runtime
dependencies. Setup and deployment: `DEPLOY.md`.

## What it does

1. **Setup** — optional target role, experience level, length (3/5/7 questions), interviewer style,
   focus areas, and a microphone check that proves the mic works before you start.
2. **Interview** — one interviewer speaks each question aloud and shows it as text. Your answer is
   transcribed live, and the turn ends **only** when you press *Done answering*: a long silence
   never cuts you off. The interviewer follows up on what you actually said (missing result,
   "we" without "I", no concrete detail). Answers are capped at 3 minutes, with a warning at 2:30.
3. **Report** — overall score, per-answer STAR breakdown and score, filler words highlighted in
   your own transcript, answer length, rambling, pauses, pace, time-to-start, and the top 3
   things to fix. Then a 1–5 rating with an optional comment, saved with the interview.
4. **History** — every interview is stored in full and **opens again**: transcript, measures,
   report and your rating. Delete removes one interview after a confirming second click.

Typing mode is available as a fallback where speech recognition is missing or blocked.

## Rules this build follows

- **At most 3 interviews per calendar day.** At the cap, *Start* is disabled and shows when it
  resets. This is a browser-side limit; see *Not in this build* for what that means.
- **Saving happens as you go.** Each answer is written the moment you press *Done answering*, so a
  closed tab loses nothing already given. An interview that is abandoned appears in History as
  **Ended early** and can still be opened.
- **AI runs on the server only.** With `ANTHROPIC_API_KEY` set, Claude tailors the questions to
  your role, asks follow-ups about what you actually said, and writes coaching notes on every
  answer. The key never reaches the browser. If Claude is slow or down, the built-in rules engine
  takes over and the interview carries on.

## Running it

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

Voice input needs HTTPS or `localhost`. Chrome and Edge are best; Safari works on recent versions;
Firefox has no speech recognition and falls back to typing. See `DEPLOY.md` for hosting.

## Not in this build

These need a backend and are deliberately out of scope for this version. They are listed so the
gap is a decision rather than a surprise:

| Spec | Not implemented |
| --- | --- |
| A1–A6 | Google sign-in, roles, the recording notice, the editable email allowlist |
| D1 | A database and file storage: interviews live in this browser only |
| H2, T1 | Audio recording and playback of your answers |
| T1–T3 | Team view, export, cross-user statistics, AI call log |
| P1, P2 | Cross-user isolation (there is no shared store, so there is nothing to isolate) |

Consequences worth knowing: your History does not follow you to another browser or device, and the
daily cap can be reset by clearing site data. Both are the price of having no server.

## Privacy

- No API key, no analytics, no third-party script. One HTML file.
- Speech recognition is done by your browser's own service (Chrome sends audio to Google for
  transcription; that is the browser's behaviour, not the app's).
- No audio is recorded or stored. Transcripts and reports are kept in this browser's `localStorage`
  and are removed when you delete the interview or clear the history.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The whole app: UI, interviewer engine, analyzer, storage |
| `DEPLOY.md` | Hosting steps (Netlify Drop or GitHub Pages) |
| `TO-DO-ON-YOUR-SIDE.md` | What still needs a human: OAuth, database, submissions |
| `Spec issues.md` | Where the class spec is wrong, implausible or self-contradictory |
