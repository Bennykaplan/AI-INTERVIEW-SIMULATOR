import crypto from 'node:crypto';
import { config, roleFor, isStaff } from './config.js';
import { one, run } from './db.js';
import { randomToken } from './http.js';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('base64url');
  const hash = crypto.scryptSync(pw, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }).toString('base64url');
  return `scrypt$${SCRYPT.N}$${salt}$${hash}`;
}

export function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [kind, n, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !n || !salt || !hash) return false;
  const got = crypto.scryptSync(pw, salt, SCRYPT.keylen, { N: Number(n), r: SCRYPT.r, p: SCRYPT.p });
  const want = Buffer.from(hash, 'base64url');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export async function createSession(accountId) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + config.sessionDays * 86400000).toISOString();
  await run('INSERT INTO sessions (token, account_id, expires_at) VALUES (?, ?, ?)', token, accountId, expires);
  return token;
}

export async function dropSession(token) {
  if (token) await run('DELETE FROM sessions WHERE token = ?', token);
}

/** Resolve the signed-in account, refreshing the role from the email allowlist. */
export async function accountFromRequest(ctx) {
  const token = ctx.cookie('sid');
  if (!token) return null;
  const row = await one(
    `SELECT a.*, s.token AS session_token FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.token = ? AND s.expires_at > now()`, token);
  if (!row) return null;
  const role = roleFor(row.email);
  if (role !== row.role) { await run('UPDATE accounts SET role = ? WHERE id = ?', role, row.id); row.role = role; }
  return row;
}

export function isStaffAccount(a) { return !!a && isStaff(a.role); }

/** Find or create the account for a verified identity. */
export async function upsertAccount({ email, name, googleSub }) {
  const e = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('That is not a usable email address.');
  const existing = await one('SELECT * FROM accounts WHERE email = ?', e);
  const role = roleFor(e);
  if (existing) {
    if (googleSub && !existing.google_sub) await run('UPDATE accounts SET google_sub = ? WHERE id = ?', googleSub, existing.id);
    if (role !== existing.role) { await run('UPDATE accounts SET role = ? WHERE id = ?', role, existing.id); existing.role = role; }
    if (name && !existing.name) { await run('UPDATE accounts SET name = ? WHERE id = ?', String(name).slice(0, 120), existing.id); existing.name = String(name).slice(0, 120); }
    return await one('SELECT * FROM accounts WHERE id = ?', existing.id);
  }
  await run('INSERT INTO accounts (email, name, role, google_sub) VALUES (?, ?, ?, ?)',
    e, String(name || '').slice(0, 120), role, googleSub || null);
  return await one('SELECT * FROM accounts WHERE email = ?', e);
}

/* ---------------- Google ID token verification ---------------- */
let certCache = { at: 0, keys: new Map() };

async function googleKeys() {
  if (Date.now() - certCache.at < 60 * 60 * 1000 && certCache.keys.size) return certCache.keys;
  const res = await fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('Google sign-in could not be checked right now.');
  const { keys } = await res.json();
  const map = new Map();
  for (const jwk of keys) {
    try { map.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })); } catch { /* skip unusable key */ }
  }
  certCache = { at: Date.now(), keys: map };
  return map;
}

/** Verify a Google ID token (JWT) without any dependency. Returns its claims. */
export async function verifyGoogleIdToken(idToken) {
  if (!config.googleClientId) throw new Error('Google sign-in is not configured on this server.');
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('That Google credential is malformed.');
  const [h, p, s] = parts;
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  if (header.alg !== 'RS256') throw new Error('Unexpected Google token algorithm.');
  const keys = await googleKeys();
  const key = keys.get(header.kid);
  if (!key) throw new Error('Google token signed with an unknown key. Try again.');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'));
  if (!ok) throw new Error('Google token signature did not verify.');
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < now) throw new Error('That Google token has expired. Try again.');
  const iss = claims.iss || '';
  if (iss !== 'accounts.google.com' && iss !== 'https://accounts.google.com') throw new Error('That token did not come from Google.');
  if (claims.aud !== config.googleClientId) throw new Error('That Google token was issued for another app.');
  if (!claims.email || claims.email_verified === false) throw new Error('Google did not confirm that email address.');
  return claims;
}
