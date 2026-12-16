import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const bad = (msg, code) => new HttpError(400, msg, { code });
export const unauthorized = (msg = 'Sign in first.') => new HttpError(401, msg, { code: 'unauthorized' });
export const forbidden = (msg = 'You cannot open that.') => new HttpError(403, msg, { code: 'forbidden' });
export const notfound = (msg = 'Not found.') => new HttpError(404, msg, { code: 'not_found' });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.webm': 'audio/webm', '.mp4': 'audio/mp4', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8',
};

function cookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isHttps(req) {
  return req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
}

function securityHeaders(req, res) {
  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "img-src 'self' data:",
    "media-src 'self' blob:",
    "connect-src 'self' https://accounts.google.com",
    "script-src 'self' https://accounts.google.com",
    "frame-src https://accounts.google.com",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "form-action 'self'",
  ].join('; ');
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'That upload is too large.', { code: 'too_large' });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createApp({ routes, auth, serveStatic }) {
  return async function handler(req, res) {
    securityHeaders(req, res);
    const url = new URL(req.url, 'http://local');
    const pathname = decodeURIComponent(url.pathname);

    const ctx = {
      req, res, url, path: pathname, query: url.searchParams,
      params: {}, cookies: cookies(req), body: null,
      cookie(name) { return ctx.cookies[name]; },
      setCookie(name, value, { maxAge = 0, httpOnly = true, sameSite = 'Lax' } = {}) {
        const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `SameSite=${sameSite}`];
        if (httpOnly) parts.push('HttpOnly');
        if (maxAge) parts.push(`Max-Age=${maxAge}`);
        if (isHttps(req)) parts.push('Secure');
        const prev = res.getHeader('Set-Cookie');
        const list = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
        list.push(parts.join('; '));
        res.setHeader('Set-Cookie', list);
      },
      json(status, obj) {
        const body = JSON.stringify(obj);
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
        res.end(body);
      },
      async jsonBody(limit = 256 * 1024) {
        if (ctx.body) return ctx.body;
        const raw = await readBody(req, limit);
        if (!raw.length) return (ctx.body = {});
        try { return (ctx.body = JSON.parse(raw.toString('utf8'))); }
        catch { throw bad('That request body is not valid JSON.', 'bad_json'); }
      },
      async rawBody(limit) {
        if (ctx.body) return ctx.body;
        return (ctx.body = await readBody(req, limit));
      },
      send(status, buf, type, extra = {}) {
        res.writeHead(status, Object.assign({
          'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store',
        }, extra));
        res.end(buf);
      },
      stream(stream, size, type) {
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Cache-Control': 'private, no-store' });
        stream.pipe(res);
      },
      noContent() { res.writeHead(204); res.end(); },
    };

    try {
      // Who is asking? Sessions are server-side; the cookie only carries the token.
      ctx.account = await auth.accountFromRequest(ctx);

      for (const r of routes) {
        const m = r.method === req.method && r.match(pathname);
        if (!m) continue;
        ctx.params = m === true ? {} : m;
        if (r.auth === 'user' && !ctx.account) throw unauthorized();
        if (r.auth === 'staff' && !ctx.account) throw unauthorized();
        if (r.auth === 'staff' && !auth.isStaffAccount(ctx.account)) throw forbidden('Team and instructor accounts only.');
        if (r.notice && ctx.account && !ctx.account.notice_accepted_at && r.notice === 'required') {
          throw new HttpError(428, 'Accept the recording notice first.', { code: 'notice_required' });
        }
        await r.handler(ctx);
        return;
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (await serveStatic(ctx)) return;
      }
      throw notfound();
    } catch (err) {
      if (res.headersSent) { res.end(); return; }
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error('[500]', req.method, pathname, err);
      ctx.json(status, {
        error: status === 500 ? 'Something went wrong on our side. The details were logged.' : err.message,
        code: (err.extra && err.extra.code) || (status === 500 ? 'server_error' : 'error'),
      });
    }
  };
}

export function route(method, pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:[A-Za-z0-9_]+/g, m => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$');
  return {
    method, handler, auth: opts.auth || null, notice: opts.notice || null,
    match(p) {
      const m = re.exec(p);
      if (!m) return null;
      const out = {};
      keys.forEach((k, i) => { out[k] = m[i + 1]; });
      return out;
    },
  };
}

export function serveStaticFrom(publicDir) {
  return async function (ctx) {
    let rel = ctx.path;
    if (rel === '/' || rel === '') rel = '/index.html';
    // Single-page app: unknown non-file paths fall back to the shell.
    let file = path.join(publicDir, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(publicDir)) throw notfound();
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (!path.extname(rel)) file = path.join(publicDir, 'index.html');
      else return false;
    }
    const stat = fs.statSync(file);
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const isHtml = type.startsWith('text/html');
    ctx.res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=300',
    });
    if (ctx.req.method === 'HEAD') return ctx.res.end(), true;
    fs.createReadStream(file).pipe(ctx.res);
    return true;
  };
}

export function randomToken(bytes = 32) { return crypto.randomBytes(bytes).toString('base64url'); }

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}
