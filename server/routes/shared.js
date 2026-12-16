import path from 'node:path';
import { config, isStaff } from '../config.js';
import { one } from '../db.js';
import { forbidden, notfound } from '../http.js';

export function publicAccount(a) {
  if (!a) return null;
  return {
    email: a.email, name: a.name, role: a.role,
    guest: /@guest\.invalid$/.test(a.email || ''),
    isStaff: isStaff(a.role),
    noticeAccepted: !!a.notice_accepted_at,
    noticeAcceptedAt: a.notice_accepted_at || null,
    firstSeen: a.created_at,
  };
}

/** The interview, if this account may see it. Owners see their own; staff see everything. */
export function interviewFor(ctx, id, { allowDeleted = false, write = false } = {}) {
  const iv = one('SELECT * FROM interviews WHERE id = ?', String(id));
  if (!iv) throw notfound('That interview does not exist.');
  const owns = iv.account_id === ctx.account.id;
  const staff = isStaff(ctx.account.role);
  if (!owns && !staff) throw forbidden('That interview belongs to someone else.');
  if (write && !owns) throw forbidden('Only the person who gave this interview can change it.');
  if (iv.deleted_at && !staff && !allowDeleted) throw notfound('That interview was deleted.');
  return iv;
}

export function audioFile(rel) {
  if (!rel) return null;
  const abs = path.join(config.dataDir, 'audio', path.basename(rel));
  return abs.startsWith(path.join(config.dataDir, 'audio')) ? abs : null;
}

export function audioName(interviewId, ord, ext) {
  const safeExt = /^[a-z0-9]{1,5}$/i.test(ext) ? ext.toLowerCase() : 'webm';
  return `${String(interviewId).replace(/[^A-Za-z0-9_-]/g, '')}-${String(ord).replace(/[^0-9]/g, '')}-${Date.now().toString(36)}.${safeExt}`;
}

export function mimeExt(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg')) return 'mp3';
  return 'webm';
}

export function intOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

export function cleanText(v, max = 5000) {
  return String(v ?? '').replace(/\u0000/g, '').slice(0, max);
}
