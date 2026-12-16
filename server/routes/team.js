import { all, one } from '../db.js';
import { route } from '../http.js';

function row(r) {
  const rep = one('SELECT overall, quality, fill_rate FROM reports WHERE interview_id = ?', r.id);
  const rating = one('SELECT score, comment FROM ratings WHERE interview_id = ?', r.id);
  const n = one('SELECT COUNT(*) AS c FROM turns WHERE interview_id = ? AND answer <> ?', r.id, '').c;
  const calls = one('SELECT COUNT(*) AS c, COALESCE(SUM(cost_usd),0) AS cost FROM ai_calls WHERE interview_id = ?', r.id);
  return {
    id: r.id, owner: r.email, ownerName: r.name, role: r.role_target, level: r.level,
    length: r.length, style: r.style, mode: r.mode, status: r.status,
    deleted: !!r.deleted_at, deletedAt: r.deleted_at,
    startedAt: r.started_at, endedAt: r.ended_at,
    questions: JSON.parse(r.plan_json || '[]').length, answered: n,
    overall: rep ? rep.overall : null, hasReport: !!rep,
    rating: rating ? rating.score : null, ratingComment: rating ? rating.comment : null,
    aiCalls: calls.c, aiCost: calls.cost,
  };
}

export const teamRoutes = [
  // T1: every interview, including the ones users deleted.
  route('GET', '/api/team/interviews', ctx => {
    const status = ctx.query.get('status');
    const where = [];
    const args = [];
    if (status && ['in_progress', 'completed', 'ended_early', 'failed'].includes(status)) { where.push('i.status = ?'); args.push(status); }
    if (ctx.query.get('deleted') === 'only') where.push('i.deleted_at IS NOT NULL');
    if (ctx.query.get('deleted') === 'hide') where.push('i.deleted_at IS NULL');
    const q = ctx.query.get('q');
    if (q) { where.push('(a.email LIKE ? OR i.role_target LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
    const rows = all(
      `SELECT i.*, a.email, a.name FROM interviews i JOIN accounts a ON a.id = i.account_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.started_at DESC LIMIT 200`, ...args);
    ctx.json(200, { items: rows.map(row) });
  }, { auth: 'staff' }),

  route('GET', '/api/team/stats', ctx => {
    const c = (sql, ...a) => one(sql, ...a).c;
    const started = c('SELECT COUNT(*) AS c FROM interviews');
    const completed = c(`SELECT COUNT(*) AS c FROM interviews WHERE status = 'completed'`);
    const endedEarly = c(`SELECT COUNT(*) AS c FROM interviews WHERE status = 'ended_early'`);
    const failed = c(`SELECT COUNT(*) AS c FROM interviews WHERE status = 'failed'`);
    const deleted = c('SELECT COUNT(*) AS c FROM interviews WHERE deleted_at IS NOT NULL');
    const avgRating = one('SELECT AVG(score) AS v, COUNT(*) AS n FROM ratings');
    const cost = one('SELECT AVG(cost) AS v, COALESCE(SUM(cost),0) AS total FROM (SELECT interview_id, SUM(cost_usd) AS cost FROM ai_calls GROUP BY interview_id)');
    const users = c('SELECT COUNT(*) AS c FROM accounts');
    ctx.json(200, {
      interviewsStarted: started, interviewsCompleted: completed, interviewsEndedEarly: endedEarly,
      interviewsFailed: failed, interviewsDeleted: deleted, accounts: users,
      averageRating: avgRating.v == null ? null : Math.round(avgRating.v * 100) / 100,
      ratedInterviews: avgRating.n,
      averageAiCostPerInterview: cost.v == null ? null : Math.round(cost.v * 1e6) / 1e6,
      totalAiCost: Math.round(cost.total * 1e6) / 1e6,
    });
  }, { auth: 'staff' }),

  // T2: everything except audio, as one file for offline evaluation.
  route('GET', '/api/team/export', ctx => {
    const interviews = all(
      `SELECT i.*, a.email, a.name FROM interviews i JOIN accounts a ON a.id = i.account_id ORDER BY i.started_at DESC`);
    const out = interviews.map(iv => {
      const turns = all('SELECT ord, qi, kind, comp, question, answer, skipped, time_to_start_ms, answer_ms, pauses_json, created_at FROM turns WHERE interview_id = ? ORDER BY ord', iv.id);
      const rep = one('SELECT * FROM reports WHERE interview_id = ?', iv.id);
      const rating = one('SELECT * FROM ratings WHERE interview_id = ?', iv.id);
      const calls = all('SELECT step, prompt_version, model, ms, cost_usd, error, created_at FROM ai_calls WHERE interview_id = ?', iv.id);
      return {
        id: iv.id,
        owner: { email: iv.email, name: iv.name },
        target_role: iv.role_target, level: iv.level, length: iv.length, style: iv.style, mode: iv.mode,
        status: iv.status, deleted: !!iv.deleted_at, deleted_at: iv.deleted_at,
        started_at: iv.started_at, ended_at: iv.ended_at,
        plan: JSON.parse(iv.plan_json || '[]'),
        turns: turns.map(t => ({
          ord: t.ord, qi: t.qi, kind: t.kind, comp: t.comp, question: t.question, answer: t.answer,
          skipped: !!t.skipped, time_to_start_ms: t.time_to_start_ms, answer_ms: t.answer_ms,
          pauses_ms: JSON.parse(t.pauses_json || '[]'), created_at: t.created_at,
        })),
        report: rep ? { overall: rep.overall, quality: rep.quality, fill_rate: rep.fill_rate, analyzer_version: rep.analyzer_version, created_at: rep.created_at, payload: JSON.parse(rep.payload_json) } : null,
        rating: rating ? { score: rating.score, comment: rating.comment, created_at: rating.created_at } : null,
        ai_calls: calls,
      };
    });
    const body = JSON.stringify({
      exported_at: new Date().toISOString(),
      exported_by: ctx.account.email,
      note: 'Audio is not included. Every transcript, measure, report, rating and AI call is.',
      interviews: out,
    }, null, 2);
    ctx.send(200, Buffer.from(body, 'utf8'), 'application/json; charset=utf-8', {
      'Content-Disposition': `attachment; filename="interviews-${new Date().toISOString().slice(0, 10)}.json"`,
    });
  }, { auth: 'staff' }),
];
