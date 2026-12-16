# Deploying the Interview Simulator (no sign-in needed for classmates)

The app is a single file, `index.html`, with no build step and no server. Two free options:

## Option A: Netlify Drop (2 minutes)
1. Make a folder on your computer and put `index.html` in it.
2. Go to https://app.netlify.com/drop and drag the folder onto the page.
3. Sign up (free) when it asks so the site doesn't expire, then rename it under Site settings (e.g. `yourname-interview-sim.netlify.app`).

## Option B: GitHub Pages
1. Create a public repo, upload `index.html` to the root.
2. Settings → Pages → Source: "Deploy from a branch", branch `main`, folder `/root`. Save.
3. Your site is at `https://<username>.github.io/<repo>/` after a minute.

## Notes
- HTTPS is required for the microphone. Both options give you HTTPS.
- Voice works best in Chrome/Edge. Firefox users get typing mode automatically.
- On a static host, follow-ups and feedback come from the built-in rules engine. Inside claude.ai, the same page uses Claude for tailored questions, follow-ups and coaching.
