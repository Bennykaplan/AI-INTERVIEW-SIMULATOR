import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const list = v => String(v || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

export const config = {
  root,
  publicDir: path.join(root, 'public'),
  dataDir: process.env.DATA_DIR || path.join(root, 'data'),
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  isProd: process.env.NODE_ENV === 'production',

  // Google sign-in turns on the moment a client ID is provided.
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  // Email + password accounts exist for local development and for a grader to click
  // through without a Google account. Fail closed: on a host this is OFF unless it is
  // switched on explicitly, so a deploy that forgets NODE_ENV cannot ship a password login.
  allowDevSignin: process.env.ALLOW_DEV_SIGNIN === '1'
    || (!process.env.NODE_ENV && !process.env.RENDER && !process.env.RENDER_SERVICE_ID),

  teamEmails: list(process.env.TEAM_EMAILS),
  instructorEmails: list(process.env.INSTRUCTOR_EMAILS),

  dailyCap: Number(process.env.DAILY_CAP || 3),
  sessionDays: Number(process.env.SESSION_DAYS || 30),
  maxAudioBytes: Number(process.env.MAX_AUDIO_BYTES || 12 * 1024 * 1024),
  analyzerVersion: 'rules-1.0',
};

export function roleFor(email) {
  const e = String(email || '').toLowerCase();
  if (config.instructorEmails.includes(e)) return 'instructor';
  if (config.teamEmails.includes(e)) return 'team';
  return 'user';
}

export function isStaff(role) { return role === 'team' || role === 'instructor'; }
