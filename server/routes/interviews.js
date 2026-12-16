import crypto from 'node:crypto';
import { config, isStaff } from '../config.js';
import { all, one, run } from '../db.js';
import { putAudio, getAudio } from '../storage.js';
import { route, bad, notfound } from '../http.js';
import { interviewFor, audioName, mimeExt, intOrNull, cleanText } from './shared.js';

const STATUSES = new Set(['in_progress', 'completed', 'ended_early', 'failed']);
// An interview left "in progress" this long was abandoned (tab closed, connection lost).
const STALE_MINUTES = 45;

/** A3: interviews started today (in the configured time zone), failed ones excluded. */
async function capInfo(accountId) {
  const tz = config.timeZone;
  const r = await one(
    `SELECT
       (SELECT COUNT(*)::int FROM interviews
         WHERE account_id = ? AND status <> 'failed'
           AND (started_at AT TIME ZONE ?)::date = (now() AT TIME ZONE ?)::date) AS used,
       ((date_trunc('day', now() AT TIME ZONE ?) + interval '1 day') AT TIME ZONE ?) AS reset_at`,
    accountId, tz, tz, tz, tz);
  // Deleting an interview does not give the day's allowance back: it is still saved (H3).
  return { cap: config.dailyCap, used: r.used, left: Math.max(0, config.dailyCap - r.used), resetAt: new Date(r.reset_at).toISOString() };
}

/** Abandoned interviews are reported as ended early, never as still running. */
async function closeStale(where, ...args) {
  await run(`UPDATE interviews SET status = 'ended_early', ended_at = COALESCE(ended_at, now())
             WHERE status = 'in_progress' AND started_at < now() - interval '${STALE_MINUTES} minutes' AND ${where}`, ...args);
}

async function turnRows(interviewId) {
  return (await all('SELECT * FROM turns WHERE interview_id = ? ORDER BY ord', interviewId)).map(t => ({
    ord: t.ord, qi: t.qi, kind: t.kind, comp: t.comp, question: t.question, answer: t.answer,
    skipped: !!t.skipped, hasAudio: !!t.audio_path,
    timeToStartMs: t.time_to_start_ms, answerMs: t.answer_ms, pauses: JSON.parse(t.pauses_json || '[]'),
  }));
}

async function reportOf(interviewId) {
  const r = await one('SELECT * FROM reports WHERE interview_id = ?', interviewId);
  if (!r) return null;
  return { overall: r.overall, quality: r.quality, fillRate: r.fill_rate, analyzerVersion: r.analyzer_version, createdAt: r.created_at, payload: JSON.parse(r.payload_json) };
}

async function ratingOf(interviewId) {
  const r = await one('SELECT score, comment, created_at FROM ratings WHERE interview_id = ?', interviewId);
  return r ? { score: r.score, comment: r.comment, createdAt: r.created_at } : null;
}

async function summaryRow(iv) {
  const x = await one(
    `SELECT
       (SELECT overall FROM reports WHERE interview_id = ?) AS overall,
       (SELECT quality FROM reports WHERE interview_id = ?) AS quality,
       (SELECT COUNT(*)::int FROM reports WHERE interview_id = ?) AS has_report,
       (SELECT score FROM ratings WHERE interview_id = ?) AS rating,
       (SELECT COUNT(*)::int FROM turns WHERE interview_id = ? AND answer <> '') AS answered`,
    iv.id, iv.id, iv.id, iv.id, iv.id);
  return {
    id: iv.id, role: iv.role_target, level: iv.level, length: iv.length, style: iv.style, mode: iv.mode,
    status: iv.status, deleted: !!iv.deleted_at, deletedAt: iv.deleted_at,
    startedAt: iv.started_at, endedAt: iv.ended_at,
    questions: JSON.parse(iv.plan_json || '[]').length, answered: x.answered,
    overall: x.overall ?? null, quality: x.quality ?? null,
    hasReport: x.has_report > 0, rating: x.rating ?? null,
    owner: undefined,
  };
}

const getIv = id => one('SELECT * FROM interviews WHERE id = ?', id);

export const interviewRoutes = [
  // A3: the cap is enforced here, not in the browser.
  route('POST', '/api/interviews', async ctx => {
    const b = await ctx.jsonBody();
    const staff = isStaff(ctx.account.role);
    if (!staff) {
      const cap = await capInfo(ctx.account.id);
      if (cap.left <= 0) {
        ctx.json(429, { error: `You have used all ${cap.cap} interviews for today. The next one unlocks at ${cap.resetAt}.`, code: 'daily_cap', cap });
        return;
      }
    }
    const plan = Array.isArray(b.plan) ? b.plan.slice(0, 10).map(p => ({ q: cleanText(p.q, 400), comp: cleanText(p.comp, 40) })) : [];
    if (!plan.length) throw bad('An interview needs at least one question.', 'no_plan');
    const id = crypto.randomUUID();
    const length = ['short', 'std'].includes(b.length) ? b.length : 'std';
    await run(`INSERT INTO interviews (id, account_id, role_target, level, length, style, mode, plan_json)
         VALUES (?, ?, ?, ?, ?, 'balanced', 'voice', ?)`,
      id, ctx.account.id, cleanText(b.role, 80), cleanText(b.level, 40), length, JSON.stringify(plan));
    const iv = await getIv(id);
    ctx.json(201, { interview: await summaryRow(iv), plan, cap: staff ? null : await capInfo(ctx.account.id) });
  }, { auth: 'user', notice: 'required' }),

  route('GET', '/api/interviews', async ctx => {
    await closeStale('account_id = ?', ctx.account.id);
    const rows = await all(`SELECT * FROM interviews WHERE account_id = ? AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 100`, ctx.account.id);
    ctx.json(200, {
      items: await Promise.all(rows.map(summaryRow)),
      cap: isStaff(ctx.account.role) ? null : await capInfo(ctx.account.id),
    });
  }, { auth: 'user' }),

  route('GET', '/api/interviews/:id', async ctx => {
    let iv = await interviewFor(ctx, ctx.params.id);
    await closeStale('id = ?', iv.id);
    iv = await getIv(iv.id);
    ctx.json(200, {
      interview: await summaryRow(iv),
      plan: JSON.parse(iv.plan_json || '[]'),
      turns: await turnRows(iv.id),
      report: await reportOf(iv.id),
      rating: await ratingOf(iv.id),
      capped: isStaff(ctx.account.role) ? null : await capInfo(ctx.account.id),
    });
  }, { auth: 'user' }),

  // An answer is written the moment it is given, so a closed tab keeps it.
  route('PUT', '/api/interviews/:id/turns', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    const ord = intOrNull(b.ord);
    if (ord == null) throw bad('A turn needs an order.', 'no_ord');
    const answer = cleanText(b.answer, 8000);
    // "Never move on with an empty answer": the server refuses one too.
    if (!answer.trim()) throw bad('Nothing was transcribed. Please repeat your answer.', 'empty_answer');
    const qi = intOrNull(b.qi) ?? 0;
    const kind = b.kind === 'follow' ? 'follow' : 'main';
    await run(`INSERT INTO turns (qi, kind, comp, question, answer, skipped, time_to_start_ms, answer_ms, pauses_json, interview_id, ord)
         VALUES (?,?,?,?,?,0,?,?,?,?,?)
         ON CONFLICT (interview_id, ord) DO UPDATE SET qi=EXCLUDED.qi, kind=EXCLUDED.kind, comp=EXCLUDED.comp,
           question=EXCLUDED.question, answer=EXCLUDED.answer, time_to_start_ms=EXCLUDED.time_to_start_ms,
           answer_ms=EXCLUDED.answer_ms, pauses_json=EXCLUDED.pauses_json`,
      qi, kind, cleanText(b.comp, 40), cleanText(b.question, 400), answer,
      intOrNull(b.timeToStartMs), intOrNull(b.answerMs), JSON.stringify(Array.isArray(b.pauses) ? b.pauses.slice(0, 200) : []),
      iv.id, ord);
    ctx.json(200, { ok: true, ord });
  }, { auth: 'user' }),

  route('PATCH', '/api/interviews/:id', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    if (b.status !== undefined) {
      if (!STATUSES.has(b.status)) throw bad('Unknown status.', 'bad_status');
      await run(`UPDATE interviews SET status = ?, ended_at = COALESCE(?, ended_at) WHERE id = ?`,
        b.status, b.status === 'in_progress' ? null : new Date().toISOString(), iv.id);
    }
    ctx.json(200, { interview: await summaryRow(await getIv(iv.id)) });
  }, { auth: 'user' }),

  // Audio per answer: raw bytes into private storage, never public.
  route('PUT', '/api/interviews/:id/turns/:ord/audio', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const ord = intOrNull(ctx.params.ord);
    if (ord == null) throw bad('Bad turn number.', 'bad_ord');
    const turn = await one('SELECT id, audio_path FROM turns WHERE interview_id = ? AND ord = ?', iv.id, ord);
    if (!turn) throw notfound('That answer has not been saved yet.');
    const raw = await ctx.rawBody(config.maxAudioBytes);
    if (!raw.length) throw bad('The recording is empty.', 'empty_audio');
    const mime = String(ctx.req.headers['content-type'] || 'audio/webm');
    if (!/^audio\//.test(mime)) throw bad('Only audio uploads are accepted.', 'bad_type');
    const name = audioName(iv.id, ord, mimeExt(mime));
    await putAudio(name, raw, mime);
    await run('UPDATE turns SET audio_path = ?, audio_mime = ? WHERE id = ?', name, mime, turn.id);
    ctx.json(200, { ok: true, bytes: raw.length });
  }, { auth: 'user' }),

  route('GET', '/api/interviews/:id/turns/:ord/audio', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { allowDeleted: isStaff(ctx.account.role) });
    const turn = await one('SELECT audio_path, audio_mime FROM turns WHERE interview_id = ? AND ord = ?', iv.id, intOrNull(ctx.params.ord) ?? -1);
    if (!turn || !turn.audio_path) throw notfound('That answer has no recording.');
    const buf = await getAudio(turn.audio_path);
    if (!buf) throw notfound('That recording could not be found.');
    const size = buf.length;
    const type = turn.audio_mime || 'audio/webm';
    const range = ctx.req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start <= end && start < size) {
          ctx.res.writeHead(206, {
            'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${size}`, 'Cache-Control': 'private, no-store',
          });
          ctx.res.end(buf.subarray(start, end + 1));
          return;
        }
      }
    }
    ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' });
    ctx.res.end(buf);
  }, { auth: 'user' }),

  route('PUT', '/api/interviews/:id/report', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody(1024 * 1024);
    const payload = b.payload;
    if (!payload || typeof payload !== 'object') throw bad('A report payload is required.', 'no_payload');
    const overall = Math.max(0, Math.min(100, Math.round(Number(payload.overall) || 0)));
    const quality = Number(payload.qual) || 0;
    const fillRate = Number(payload.fillRate) || 0;
    await run(`INSERT INTO reports (interview_id, overall, quality, fill_rate, analyzer_version, payload_json) VALUES (?,?,?,?,?,?)
               ON CONFLICT (interview_id) DO UPDATE SET overall=EXCLUDED.overall, quality=EXCLUDED.quality, fill_rate=EXCLUDED.fill_rate,
                 analyzer_version=EXCLUDED.analyzer_version, payload_json=EXCLUDED.payload_json, created_at=now()`,
      iv.id, overall, quality, fillRate, config.analyzerVersion, JSON.stringify(payload));
    await run(`INSERT INTO ai_calls (interview_id, step, prompt_version, model, input, output, ms, cost_usd)
               VALUES (?, 'report', ?, 'rules', ?, ?, 0, 0)`,
      iv.id, config.analyzerVersion, JSON.stringify({ turns: (payload.groups || []).length }), JSON.stringify({ overall, fixes: (payload.fixes || []).map(f => f.title) }));
    ctx.json(200, { ok: true, report: await reportOf(iv.id) });
  }, { auth: 'user' }),

  // F5: the rating is part of the saved interview.
  route('PUT', '/api/interviews/:id/rating', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    const score = Math.round(Number(b.score));
    if (!(score >= 1 && score <= 5)) throw bad('Pick a rating from 1 to 5.', 'bad_score');
    const comment = cleanText(b.comment, 500);
    await run(`INSERT INTO ratings (interview_id, score, comment) VALUES (?,?,?)
               ON CONFLICT (interview_id) DO UPDATE SET score=EXCLUDED.score, comment=EXCLUDED.comment, created_at=now()`,
      iv.id, score, comment);
    ctx.json(200, { rating: await ratingOf(iv.id) });
  }, { auth: 'user' }),

  // H3: deleting removes it from the owner's list. Nothing is erased.
  route('DELETE', '/api/interviews/:id', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    await run(`UPDATE interviews SET deleted_at = now() WHERE id = ?`, iv.id);
    ctx.json(200, { ok: true, id: iv.id });
  }, { auth: 'user' }),

  route('GET', '/api/interviews/:id/ai-calls', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id);
    const rows = await all('SELECT * FROM ai_calls WHERE interview_id = ? ORDER BY id', iv.id);
    ctx.json(200, { items: rows });
  }, { auth: 'user' }),

  // Any AI step the page runs is logged here for the team.
  route('POST', '/api/interviews/:id/ai-calls', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    const step = ['question', 'follow-up', 'transcription', 'report'].includes(b.step) ? b.step : 'follow-up';
    await run(`INSERT INTO ai_calls (interview_id, step, prompt_version, model, input, output, ms, cost_usd, error)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      iv.id, step, cleanText(b.promptVersion, 60), cleanText(b.model, 60) || 'unknown',
      cleanText(b.input, 4000), cleanText(b.output, 4000),
      intOrNull(b.ms) || 0, Number(b.costUsd) || 0, b.error ? cleanText(b.error, 500) : null);
    ctx.json(201, { ok: true });
  }, { auth: 'user' }),
];
