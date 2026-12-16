import { config, roleFor } from '../config.js';
import { one, run, dbKind } from '../db.js';
import { storageKind } from '../storage.js';
import crypto from 'node:crypto';
import { route, bad, unauthorized, HttpError } from '../http.js';
import {
  createSession, dropSession, verifyGoogleIdToken, upsertAccount, hashPassword, verifyPassword,
} from '../auth.js';
import { publicAccount } from './shared.js';

const guestIps = new Map(); // ip -> { day, n }
function clientIp(ctx) {
  const fwd = String(ctx.req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || ctx.req.socket.remoteAddress || 'unknown';
}

async function startSession(ctx, account) {
  const token = await createSession(account.id);
  ctx.setCookie('sid', token, { maxAge: config.sessionDays * 86400 });
  return account;
}

export const authRoutes = [
  // Health check for the host. No session, no data, no cost.
  route('GET', '/healthz', async ctx => {
    let db = 'ok';
    try { await one('SELECT 1 AS x'); } catch (e) { db = 'unreachable'; console.error('[healthz]', e.message); }
    const ok = db === 'ok';
    ctx.json(ok ? 200 : 503, {
      ok, db, dbKind, storage: storageKind, ai: !!config.anthropicKey, uptime: Math.round(process.uptime()),
      signIn: config.googleClientId ? 'google' : (config.allowDevSignin ? 'dev' : 'none'),
    });
  }),

  route('GET', '/api/config', ctx => {
    ctx.json(200, {
      googleClientId: config.googleClientId || null,
      devSignin: config.allowDevSignin,
      guest: config.allowGuest,
      dailyCap: config.dailyCap,
      analyzerVersion: config.analyzerVersion,
      ai: !!config.anthropicKey,
    });
  }),

  route('GET', '/api/me', ctx => {
    ctx.json(200, { account: publicAccount(ctx.account) });
  }),

  // Google sign-in: the browser hands us an ID token, we verify it ourselves.
  route('POST', '/api/auth/google', async ctx => {
    const { credential } = await ctx.jsonBody();
    if (!credential) throw bad('A Google credential is required.', 'missing_credential');
    let claims;
    try { claims = await verifyGoogleIdToken(credential); }
    catch (e) { throw bad(e.message || 'Google sign-in failed.', 'google_failed'); }
    const account = await upsertAccount({ email: claims.email, name: claims.name || '', googleSub: claims.sub });
    await startSession(ctx, account);
    ctx.json(200, { account: publicAccount(account) });
  }),

  // Development / grader sign-in. Refused unless ALLOW_DEV_SIGNIN is on.
  route('POST', '/api/auth/dev', async ctx => {
    if (!config.allowDevSignin) throw unauthorized('Sign in with Google.');
    const { email, password } = await ctx.jsonBody();
    const e = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw bad('Enter an email address like you@school.edu.', 'bad_email');
    if (String(password || '').length < 8) throw bad('Use a password of at least 8 characters.', 'weak_password');
    const existing = await one('SELECT * FROM accounts WHERE email = ?', e);
    if (existing && existing.google_sub && !existing.pw_hash) {
      throw bad('That address signs in with Google. Use the Google button.', 'use_google');
    }
    if (existing && existing.pw_hash && !verifyPassword(password, existing.pw_hash)) {
      throw bad('That password does not match this email.', 'bad_password');
    }
    let account = existing;
    if (!account) {
      await run('INSERT INTO accounts (email, name, role, pw_hash) VALUES (?, ?, ?, ?)', e, e.split('@')[0], roleFor(e), hashPassword(password));
      account = await one('SELECT * FROM accounts WHERE email = ?', e);
    }
    await startSession(ctx, account);
    ctx.json(200, { account: publicAccount(account) });
  }),

  // Guest: a fresh account with no email of its own, for trying the app without Google.
  route('POST', '/api/auth/guest', async ctx => {
    if (!config.allowGuest) throw unauthorized('Guest access is turned off. Sign in with Google.');
    const day = new Date().toISOString().slice(0, 10);
    const ip = clientIp(ctx);
    const g = guestIps.get(ip);
    if (g && g.day === day && g.n >= config.guestsPerIpPerDay) {
      throw new HttpError(429, 'Too many guest sessions from this network today. Sign in with Google instead.', { code: 'guest_limit' });
    }
    guestIps.set(ip, g && g.day === day ? { day, n: g.n + 1 } : { day, n: 1 });
    const email = `guest-${crypto.randomBytes(6).toString('hex')}@guest.invalid`;
    await run('INSERT INTO accounts (email, name, role) VALUES (?, ?, ?)', email, 'Guest', 'user');
    const account = await one('SELECT * FROM accounts WHERE email = ?', email);
    await startSession(ctx, account);
    ctx.json(200, { account: publicAccount(account) });
  }),

  route('POST', '/api/auth/signout', async ctx => {
    await dropSession(ctx.cookie('sid'));
    ctx.setCookie('sid', '', { maxAge: -1 });
    ctx.json(200, { ok: true });
  }),

  // A4: the recording notice must be accepted before anything else works.
  route('POST', '/api/me/notice', async ctx => {
    if (!ctx.account) throw unauthorized();
    await run(`UPDATE accounts SET notice_accepted_at = now() WHERE id = ? AND notice_accepted_at IS NULL`, ctx.account.id);
    ctx.json(200, { account: publicAccount(await one('SELECT * FROM accounts WHERE id = ?', ctx.account.id)) });
  }, { auth: 'user' }),
];
