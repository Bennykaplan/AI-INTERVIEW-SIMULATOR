import http from 'node:http';
import { config } from './config.js';
import './db.js';
import { createApp, serveStaticFrom } from './http.js';
import * as auth from './auth.js';
import { authRoutes } from './routes/auth.js';
import { interviewRoutes } from './routes/interviews.js';
import { teamRoutes } from './routes/team.js';
import { aiRoutes } from './routes/ai.js';

const routes = [...authRoutes, ...aiRoutes, ...interviewRoutes, ...teamRoutes];
const handler = createApp({ routes, auth, serveStatic: serveStaticFrom(config.publicDir) });

export function createServer() { return http.createServer(handler); }

if (process.env.NODE_ENV !== 'test') {
  const server = createServer();
  server.listen(config.port, config.host, () => {
    console.log(`AI Interview Simulator on http://localhost:${config.port}`);
    if (!config.googleClientId) console.warn('! GOOGLE_CLIENT_ID is not set: the Google button cannot work.');
    if (config.allowDevSignin) console.warn('! Email + password sign-in is enabled (ALLOW_DEV_SIGNIN). Turn it off in production.');
    if (!config.anthropicKey) console.warn('! ANTHROPIC_API_KEY is not set: the interviewer uses the built-in rules engine.');
    if (!config.teamEmails.length) console.warn('! TEAM_EMAILS is empty: nobody has the team role yet.');
  });
}
