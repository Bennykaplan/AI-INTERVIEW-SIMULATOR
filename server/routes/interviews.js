import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, isStaff } from '../config.js';
import { all, one, run, tx } from '../db.js';
import { route, bad, forbidden, notfound } from '../http.js';
import { interviewFor, audioFile, audioName, mimeExt, intOrNull, cleanText } from './shared.js';

const STATUSES = new Set(['in_progress', 'completed', 'ended_early', 'failed']);

function capInfo(accountId) {
  const used = one(
    `SELECT COUNT(*) AS c FROM interviews
     WHERE account_id = ? AND deleted_at IS NULL AND status <> 'failed'
       AND date(started_at, 'localtime') = date('now', 'localtime')`, accountId).c;
  const d = new Date();
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return { cap: config.dailyCap, used, left: Math.max(0, config.dailyCap - used), resetAt: next.toISOString() };
}

function turnRows(interviewId) {
  return all('SELECT * FROM turns WHERE interview_id = ? ORDER BY ord', interviewId).map(t => ({
    ord: t.ord, qi: t.qi, kind: t.kind, comp: t.comp, question: t.question, answer: t.answer,
    skipped: !!t.skipped, hasAudio: !!t.audio_path,
    timeToStartMs: t.time_to_start_ms, answerMs: t.answer_ms, pauses: JSON.parse(t.pauses_json || '[]'),
  }));
}

function reportOf(interviewId) {
  const r = one('SELECT * FROM reports WHERE interview_id = ?', interviewId);
  if (!r) return null;
  return { overall: r.overall, quality: r.quality, fillRate: r.fill_rate, analyzerVersion: r.analyzer_version, createdAt: r.created_at, payload: JSON.parse(r.payload_json) };
}

function ratingOf(interviewId) {
  const r = one('SELECT score, comment, created_at FROM ratings WHERE interview_id = ?', interviewId);
  return r ? { score: r.score, comment: r.comment, createdAt: r.created_at } : null;
}

function summaryRow(iv) {
  const rep = one('SELECT overall, quality, fill_rate FROM reports WHERE interview_id = ?', iv.id);
  const rating = one('SELECT score FROM ratings WHERE interview_id = ?', iv.id);
  const n = one(`SELECT COUNT(*) AS c FROM turns WHERE interview_id = ? AND answer <> ''`, iv.id).c;
  return {
    id: iv.id, role: iv.role_target, level: iv.level, length: iv.length, style: iv.style, mode: iv.mode,
    status: iv.status, deleted: !!iv.deleted_at, deletedAt: iv.deleted_at,
    startedAt: iv.started_at, endedAt: iv.ended_at,
    questions: JSON.parse(iv.plan_json || '[]').length, answered: n,
    overall: rep ? rep.overall : null, quality: rep ? rep.quality : null,
    hasReport: !!rep, rating: rating ? rating.score : null,
    owner: undefined,
  };
}

export const interviewRoutes = [
  // A3: the cap is enforced here, not in the browser.
  route('POST', '/api/interviews', async ctx => {
    const b = await ctx.jsonBody();
    const staff = isStaff(ctx.account.role);
    if (!staff) {
      const cap = capInfo(ctx.account.id);
      if (cap.left <= 0) {
        ctx.json(429, { error: `You have used all ${cap.cap} interviews for today. The next one unlocks at ${cap.resetAt}.`, code: 'daily_cap', cap });
        return;
      }
    }
    const plan = Array.isArray(b.plan) ? b.plan.slice(0, 10).map(p => ({ q: cleanText(p.q, 400), comp: cleanText(p.comp, 40) })) : [];
    if (!plan.length) throw bad('An interview needs at least one question.', 'no_plan');
    const id = crypto.randomUUID();
    const length = ['short', 'std', 'long'].includes(b.length) ? b.length : 'std';
    const style = ['friendly', 'balanced', 'tough'].includes(b.style) ? b.style : 'balanced';
    const mode = b.mode === 'type' ? 'type' : 'voice';
    run(`INSERT INTO interviews (id, account_id, role_target, level, length, style, mode, plan_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id, ctx.account.id, cleanText(b.role, 80), cleanText(b.level, 40), length, style, mode, JSON.stringify(plan));
    const iv = one('SELECT * FROM interviews WHERE id = ?', id);
    ctx.json(201, { interview: summaryRow(iv), plan, cap: staff ? null : capInfo(ctx.account.id) });
  }, { auth: 'user', notice: 'required' }),

  route('GET', '/api/interviews', ctx => {
    const rows = all(`SELECT * FROM interviews WHERE account_id = ? AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 100`, ctx.account.id);
    ctx.json(200, { items: rows.map(summaryRow), cap: isStaff(ctx.account.role) ? null : capInfo(ctx.account.id) });
  }, { auth: 'user' }),

  route('GET', '/api/interviews/:id', ctx => {
    const iv = interviewFor(ctx, ctx.params.id);
    ctx.json(200, {
      interview: summaryRow(iv),
      plan: JSON.parse(iv.plan_json || '[]'),
      turns: turnRows(iv.id),
      report: reportOf(iv.id),
      rating: ratingOf(iv.id),
      capped: isStaff(ctx.account.role) ? null : capInfo(ctx.account.id),
    });
  }, { auth: 'user' }),

  // An answer is written the moment it is given, so a closed tab keeps it.
  route('PUT', '/api/interviews/:id/turns', async ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    const ord = intOrNull(b.ord);
    if (ord == null) throw bad('A turn needs an order.', 'no_ord');
    const qi = intOrNull(b.qi) ?? 0;
    const kind = b.kind === 'follow' ? 'follow' : 'main';
    const existing = one('SELECT id FROM turns WHERE interview_id = ? AND ord = ?', iv.id, ord);
    const vals = [
      qi, kind, cleanText(b.comp, 40), cleanText(b.question, 400), cleanText(b.answer, 8000),
      b.skipped ? 1 : 0, intOrNull(b.timeToStartMs), intOrNull(b.answerMs), JSON.stringify(Array.isArray(b.pauses) ? b.pauses.slice(0, 200) : []),
    ];
    if (existing) {
      run(`UPDATE turns SET qi=?, kind=?, comp=?, question=?, answer=?, skipped=?, time_to_start_ms=?, answer_ms=?, pauses_json=? WHERE interview_id=? AND ord=?`, ...vals, iv.id, ord);
    } else {
      run(`INSERT INTO turns (qi, kind, comp, question, answer, skipped, time_to_start_ms, answer_ms, pauses_json, interview_id, ord)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`, ...vals, iv.id, ord);
    }
    ctx.json(200, { ok: true, ord });
  }, { auth: 'user' }),

  route('PATCH', '/api/interviews/:id', async ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    if (b.status !== undefined) {
      if (!STATUSES.has(b.status)) throw bad('Unknown status.', 'bad_status');
      run(`UPDATE interviews SET status = ?, ended_at = COALESCE(?, ended_at) WHERE id = ?`,
        b.status, b.status === 'in_progress' ? null : new Date().toISOString(), iv.id);
    }
    ctx.json(200, { interview: summaryRow(one('SELECT * FROM interviews WHERE id = ?', iv.id)) });
  }, { auth: 'user' }),

  // Audio per answer: raw bytes, stored outside the web root, never public.
  route('PUT', '/api/interviews/:id/turns/:ord/audio', async ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { write: true });
    const ord = intOrNull(ctx.params.ord);
    if (ord == null) throw bad('Bad turn number.', 'bad_ord');
    const turn = one('SELECT id FROM turns WHERE interview_id = ? AND ord = ?', iv.id, ord);
    if (!turn) throw notfound('That answer has not been saved yet.');
    const raw = await ctx.rawBody(config.maxAudioBytes);
    if (!raw.length) throw bad('The recording is empty.', 'empty_audio');
    const mime = String(ctx.req.headers['content-type'] || 'audio/webm');
    if (!/^audio\//.test(mime)) throw bad('Only audio uploads are accepted.', 'bad_type');
    const name = audioName(iv.id, ord, mimeExt(mime));
    fs.writeFileSync(path.join(config.dataDir, 'audio', name), raw);
    const old = one('SELECT audio_path FROM turns WHERE id = ?', turn.id).audio_path;
    run('UPDATE turns SET audio_path = ?, audio_mime = ? WHERE id = ?', name, mime, turn.id);
    if (old && old !== name) { try { fs.unlinkSync(path.join(config.dataDir, 'audio', path.basename(old))); } catch { /* already gone */ } }
    ctx.json(200, { ok: true, bytes: raw.length });
  }, { auth: 'user' }),

  route('GET', '/api/interviews/:id/turns/:ord/audio', ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { allowDeleted: isStaff(ctx.account.role) });
    const turn = one('SELECT audio_path, audio_mime FROM turns WHERE interview_id = ? AND ord = ?', iv.id, intOrNull(ctx.params.ord) ?? -1);
    if (!turn || !turn.audio_path) throw notfound('That answer has no recording.');
    const abs = audioFile(turn.audio_path);
    if (!abs || !fs.existsSync(abs)) throw notfound('That recording is no longer on disk.');
    const stat = fs.statSync(abs);
    const type = turn.audio_mime || 'audio/webm';
    const range = ctx.req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        if (start <= end && start < stat.size) {
          ctx.res.writeHead(206, {
            'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Cache-Control': 'private, no-store',
          });
          fs.createReadStream(abs, { start, end }).pipe(ctx.res);
          return;
        }
      }
    }
    ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' });
    fs.createReadStream(abs).pipe(ctx.res);
  }, { auth: 'user' }),

  route('PUT', '/api/interviews/:id/report', async ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody(1024 * 1024);
    const payload = b.payload;
    if (!payload || typeof payload !== 'object') throw bad('A report payload is required.', 'no_payload');
    const overall = Math.max(0, Math.min(100, Math.round(Number(payload.overall) || 0)));
    const quality = Number(payload.qual) || 0;
    const fillRate = Number(payload.fillRate) || 0;
    tx(() => {
      if (one('SELECT 1 AS x FROM reports WHERE interview_id = ?', iv.id)) {
        run('UPDATE reports SET overall=?, quality=?, fill_rate=?, analyzer_version=?, payload_json=?, created_at=datetime(\'now\') WHERE interview_id=?',
          overall, quality, fillRate, config.analyzerVersion, JSON.stringify(payload), iv.id);
      } else {
        run('INSERT INTO reports (interview_id, overall, quality, fill_rate, analyzer_version, payload_json) VALUES (?,?,?,?,?,?)',
          iv.id, overall, quality, fillRate, config.analyzerVersion, JSON.stringify(payload));
      }
      run(`INSERT INTO ai_calls (interview_id, step, prompt_version, model, input, output, ms, cost_usd)
           VALUES (?, 'report', ?, 'rules', ?, ?, 0, 0)`,
        iv.id, config.analyzerVersion, JSON.stringify({ turns: (payload.groups || []).length }), JSON.stringify({ overall, fixes: (payload.fixes || []).map(f => f.title) }));
    });
    ctx.json(200, { ok: true, report: reportOf(iv.id) });
  }, { auth: 'user' }),

  // F5: the rating is part of the saved interview.
  route('PUT', '/api/interviews/:id/rating', async ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    const score = Math.round(Number(b.score));
    if (!(score >= 1 && score <= 5)) throw bad('Pick a rating from 1 to 5.', 'bad_score');
    const comment = cleanText(b.comment, 500);
    if (one('SELECT 1 AS x FROM ratings WHERE interview_id = ?', iv.id)) {
      run(`UPDATE ratings SET score=?, comment=?, created_at=datetime('now') WHERE interview_id=?`, score, comment, iv.id);
    } else {
      run('INSERT INTO ratings (interview_id, score, comment) VALUES (?,?,?)', iv.id, score, comment);
    }
    ctx.json(200, { rating: ratingOf(iv.id) });
  }, { auth: 'user' }),

  // H3: deleting removes it from the owner's list. Nothing is erased.
  route('DELETE', '/api/interviews/:id', ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { write: true });
    run(`UPDATE interviews SET deleted_at = datetime('now') WHERE id = ?`, iv.id);
    ctx.json(200, { ok: true, id: iv.id });
  }, { auth: 'user' }),

  route('GET', '/api/interviews/:id/ai-calls', ctx => {
    const iv = interviewFor(ctx, ctx.params.id);
    const rows = all('SELECT * FROM ai_calls WHERE interview_id = ? ORDER BY id', iv.id);
    ctx.json(200, { items: rows });
  }, { auth: 'user' }),

  // Any AI step the page runs (Claude-in-page mode) is logged here for the team.
  route('POST', '/api/interviews/:id/ai-calls', async ctx => {
    const iv = interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    const step = ['question', 'follow-up', 'transcription', 'report'].includes(b.step) ? b.step : 'follow-up';
    run(`INSERT INTO ai_calls (interview_id, step, prompt_version, model, input, output, ms, cost_usd, error)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      iv.id, step, cleanText(b.promptVersion, 60), cleanText(b.model, 60) || 'unknown',
      cleanText(b.input, 4000), cleanText(b.output, 4000),
      intOrNull(b.ms) || 0, Number(b.costUsd) || 0, b.error ? cleanText(b.error, 500) : null);
    ctx.json(201, { ok: true });
  }, { auth: 'user' }),
];
