// Database: Postgres everywhere.
//   Production: Supabase Postgres over DATABASE_URL (session pooler).
//   Local dev:  PGlite (embedded Postgres) in .localdb/, same SQL, nothing to install.
//   Tests:      PGlite in memory.
// Queries are written with `?` placeholders and converted to $1, $2… here.
import path from 'node:path';
import { config } from './config.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','team','instructor')),
  pw_hash TEXT,
  google_sub TEXT,
  notice_accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS interviews (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role_target TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT '',
  length TEXT NOT NULL DEFAULT 'std',
  style TEXT NOT NULL DEFAULT 'balanced',
  mode TEXT NOT NULL DEFAULT 'voice',
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed','ended_early','failed')),
  deleted_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  plan_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS interviews_owner ON interviews(account_id, started_at DESC);

CREATE TABLE IF NOT EXISTS turns (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  qi INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('main','follow')),
  comp TEXT NOT NULL DEFAULT '',
  question TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  skipped INTEGER NOT NULL DEFAULT 0,
  audio_path TEXT,
  audio_mime TEXT,
  time_to_start_ms INTEGER,
  answer_ms INTEGER,
  pauses_json TEXT NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (interview_id, ord)
);

CREATE TABLE IF NOT EXISTS reports (
  interview_id TEXT PRIMARY KEY REFERENCES interviews(id) ON DELETE CASCADE,
  overall INTEGER,
  quality DOUBLE PRECISION,
  fill_rate DOUBLE PRECISION,
  analyzer_version TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ratings (
  interview_id TEXT PRIMARY KEY REFERENCES interviews(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_calls (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  interview_id TEXT REFERENCES interviews(id) ON DELETE CASCADE,
  step TEXT NOT NULL,
  prompt_version TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT 'rules',
  input TEXT NOT NULL DEFAULT '',
  output TEXT NOT NULL DEFAULT '',
  ms INTEGER NOT NULL DEFAULT 0,
  cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_calls_interview ON ai_calls(interview_id);
`;

/** `?` placeholders → `$1…$n` (no query here puts a literal `?` inside a string). */
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

let query; // (sql, params) => Promise<rows>
export let dbKind;

if (process.env.DATABASE_URL) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, v => Number(v));    // int8 (COUNT) → number
  pg.types.setTypeParser(1700, v => Number(v));  // numeric (AVG) → number
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    // Supabase requires TLS; its pooler certificate is not in Node's default store.
    ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
    max: Number(process.env.DB_POOL_MAX || 5),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  pool.on('error', e => console.error('[db] idle client error', e.message));
  query = async (sql, params) => (await pool.query(sql, params)).rows;
  dbKind = 'postgres';
} else {
  // Render's disk is wiped on every deploy and every wake-up: refuse to pretend.
  if (process.env.RENDER) throw new Error('DATABASE_URL is not set. Add the Supabase connection string in the Render dashboard.');
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = process.env.NODE_ENV === 'test' ? undefined : path.join(config.root, '.localdb');
  const lite = dir ? new PGlite(dir) : new PGlite();
  await lite.waitReady;
  query = async (sql, params) => (await lite.query(sql, params)).rows;
  query.exec = s => lite.exec(s);
  dbKind = dir ? 'pglite' : 'pglite-memory';
}

if (query.exec) await query.exec(SCHEMA);
else await query(SCHEMA);

export const all = (sql, ...a) => query(toPg(sql), a);
export const one = async (sql, ...a) => (await query(toPg(sql), a))[0];
export const run = async (sql, ...a) => { await query(toPg(sql), a); };
