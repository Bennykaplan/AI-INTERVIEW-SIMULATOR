// Answer audio storage.
//   Production: a PRIVATE Supabase Storage bucket, reached with the service_role key from
//   the server only. The browser never gets a storage URL: audio is streamed through our
//   own endpoint after the ownership check (spec P1, P2).
//   Local dev and tests: files under DATA_DIR/audio.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || 'answers';

export const storageKind = SB_URL && SB_KEY ? 'supabase' : 'disk';

if (storageKind === 'disk' && process.env.RENDER) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set on Render: its disk is wiped on every restart.');
}

const localDir = path.join(config.dataDir, 'audio');
if (storageKind === 'disk') fs.mkdirSync(localDir, { recursive: true });

const safe = name => path.basename(String(name));
// Legacy service_role keys are JWTs and go in both headers. New secret keys (sb_secret_…)
// go in apikey only; Supabase's gateway turns them into a short-lived token itself.
const headers = extra => (SB_KEY.startsWith('sb_')
  ? { apikey: SB_KEY, ...extra }
  : { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY, ...extra });
const objUrl = (name, prefix = '') => `${SB_URL}/storage/v1/object/${prefix}${BUCKET}/${encodeURIComponent(safe(name))}`;

export async function putAudio(name, buf, mime) {
  if (storageKind === 'disk') { fs.writeFileSync(path.join(localDir, safe(name)), buf); return; }
  const res = await fetch(objUrl(name), {
    method: 'POST', body: buf, signal: AbortSignal.timeout(30000),
    headers: headers({ 'Content-Type': mime, 'x-upsert': 'true' }),
  });
  if (!res.ok) throw new Error(`audio upload failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/** The whole recording as a Buffer, or null if it is gone. */
export async function getAudio(name) {
  if (storageKind === 'disk') {
    const f = path.join(localDir, safe(name));
    return fs.existsSync(f) ? fs.readFileSync(f) : null;
  }
  const res = await fetch(objUrl(name, 'authenticated/'), { headers: headers(), signal: AbortSignal.timeout(30000) });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`audio download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteAudio(name) {
  try {
    if (storageKind === 'disk') { fs.unlinkSync(path.join(localDir, safe(name))); return; }
    await fetch(`${SB_URL}/storage/v1/object/${BUCKET}`, {
      method: 'DELETE', signal: AbortSignal.timeout(15000),
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: [safe(name)] }),
    });
  } catch { /* already gone */ }
}
