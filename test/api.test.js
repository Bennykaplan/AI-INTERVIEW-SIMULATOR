import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate the database and the audio files for this run before the app is imported.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivs-test-'));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_SIGNIN = '1';
process.env.TEAM_EMAILS = 'team@example.com';
process.env.INSTRUCTOR_EMAILS = 'teacher@example.com';
process.env.DAILY_CAP = '3';

const { createServer } = await import('../server/index.js');

const server = createServer();
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

/** Minimal cookie-keeping client, one per signed-in identity. */
function client() {
  let cookie = '';
  return async function (method, url, { json, body, headers = {} } = {}) {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    let payload = body;
    if (json !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(json); }
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of set) {
      const pair = c.split(';')[0];
      const name = pair.split('=')[0];
      if (c.includes('Max-Age=-1') || c.includes('Max-Age=0')) cookie = '';
      else if (name === 'sid') cookie = pair;
    }
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    return { status: res.status, body: parsed, headers: res.headers, raw: text };
  };
}

const signIn = async (c, email) => {
  const r = await c('POST', '/api/auth/dev', { json: { email, password: 'correct horse battery' } });
  assert.equal(r.status, 200, `sign in ${email}: ${JSON.stringify(r.body)}`);
  return r.body.account;
};

test('config endpoint is public and says how to sign in', async () => {
  const c = client();
  const r = await c('GET', '/api/config');
  assert.equal(r.status, 200);
  assert.equal(r.body.devSignin, true);
  assert.equal(r.body.dailyCap, 3);
});

test('nothing works signed out', async () => {
  const c = client();
  const me = await c('GET', '/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.account, null, 'signed out means no account, not an error');
  for (const url of ['/api/interviews', '/api/team/interviews', '/api/team/stats']) {
    const r = await c('GET', url);
    assert.equal(r.status, 401, `${url} must be 401, got ${r.status}`);
  }
});

test('the recording notice is required before an interview can start', async () => {
  const c = client();
  const account = await signIn(c, 'newbie@example.com');
  assert.equal(account.noticeAccepted, false);
  const blocked = await c('POST', '/api/interviews', { json: { plan: [{ q: 'Tell me about a time.', comp: 'teamwork' }] } });
  assert.equal(blocked.status, 428);
  assert.equal(blocked.body.code, 'notice_required');
  const accepted = await c('POST', '/api/me/notice');
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.account.noticeAccepted, true);
});

test('a full interview: answers saved, report, rating, history, delete', async () => {
  const c = client();
  await signIn(c, 'student@example.com');
  await c('POST', '/api/me/notice');

  const started = await c('POST', '/api/interviews', {
    json: { role: 'Software intern', level: 'Entry level', length: 'short', style: 'balanced', mode: 'typed',
      plan: [{ q: 'Tell me about a time you shipped something.', comp: 'initiative' }, { q: 'Tell me about a conflict.', comp: 'conflict' }] },
  });
  assert.equal(started.status, 201);
  const id = started.body.interview.id;
  assert.equal(started.body.cap.used, 1);
  assert.equal(started.body.cap.left, 2);

  // One answer, saved the way the page does it.
  const turn = await c('PUT', `/api/interviews/${id}/turns`, {
    json: { ord: 0, qi: 0, kind: 'main', comp: 'initiative', question: 'Tell me about a time you shipped something.',
      answer: 'At my campus job I built the scheduling sheet, and we cut mistakes by 30 percent.', timeToStartMs: 1500, answerMs: 42000, pauses: [3200] },
  });
  assert.equal(turn.status, 200);

  // The audio for that answer goes up as raw bytes and comes back only to its owner.
  const audioRes = await c('PUT', `/api/interviews/${id}/turns/0/audio`, { body: Buffer.from('fake-opus-bytes'), headers: { 'content-type': 'audio/webm' } });
  assert.equal(audioRes.status, 200);
  const got = await c('GET', `/api/interviews/${id}/turns/0/audio`);
  assert.equal(got.status, 200);
  assert.equal(got.raw, 'fake-opus-bytes');

  const finished = await c('PATCH', `/api/interviews/${id}`, { json: { status: 'ended_early' } });
  assert.equal(finished.body.interview.status, 'ended_early');

  const report = { overall: 72, qual: 3.5, fillRate: 1.2, fixes: [{ title: 'Finish with a result', why: 'x', how: 'y', ex: 'z' }], groups: [{ q: 'q', turns: [] }] };
  const savedReport = await c('PUT', `/api/interviews/${id}/report`, { json: { payload: report } });
  assert.equal(savedReport.status, 200);
  assert.equal(savedReport.body.report.overall, 72);
  assert.equal(savedReport.body.report.payload.fixes[0].title, 'Finish with a result');

  const rated = await c('PUT', `/api/interviews/${id}/rating`, { json: { score: 5, comment: 'The filler count was the useful part.' } });
  assert.equal(rated.status, 200);
  assert.equal(rated.body.rating.score, 5);
  const badScore = await c('PUT', `/api/interviews/${id}/rating`, { json: { score: 9 } });
  assert.equal(badScore.status, 400);

  const list = await c('GET', '/api/interviews');
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.items[0].overall, 72);
  assert.equal(list.body.items[0].answered, 1);
  assert.equal(list.body.items[0].status, 'ended_early');
  assert.equal(list.body.cap.left, 2);

  const full = await c('GET', `/api/interviews/${id}`);
  assert.equal(full.body.turns.length, 1);
  assert.equal(full.body.turns[0].hasAudio, true);
  assert.equal(full.body.report.rating, undefined);
  assert.equal(full.body.rating.score, 5);

  const aiCalls = await c('GET', `/api/interviews/${id}/ai-calls`);
  assert.equal(aiCalls.body.items.length, 1);
  assert.equal(aiCalls.body.items[0].step, 'report');

  // Deleting hides it from the owner and keeps it for the team.
  const del = await c('DELETE', `/api/interviews/${id}`);
  assert.equal(del.status, 200);
  const afterDelete = await c('GET', `/api/interviews`);
  assert.equal(afterDelete.body.items.length, 0);
  const gone = await c('GET', `/api/interviews/${id}`);
  assert.equal(gone.status, 404);
});

test('one user cannot reach another user by id', async () => {
  const owner = client();
  await signIn(owner, 'owner2@example.com');
  await owner('POST', '/api/me/notice');
  const made = await owner('POST', '/api/interviews', { json: { plan: [{ q: 'Q one?', comp: 'teamwork' }] } });
  const id = made.body.interview.id;
  await owner('PUT', `/api/interviews/${id}/turns`, { json: { ord: 0, qi: 0, kind: 'main', question: 'Q one?', answer: 'Private answer.' } });

  const other = client();
  await signIn(other, 'nosy@example.com');
  await other('POST', '/api/me/notice');
  const payload = { json: { ord: 1, qi: 0, kind: 'main', question: 'x', answer: 'y' } };
  for (const [method, url, opts] of [
    ['GET', `/api/interviews/${id}`, {}],
    ['GET', `/api/interviews/${id}/turns/0/audio`, {}],
    ['PUT', `/api/interviews/${id}/turns`, payload],
    ['DELETE', `/api/interviews/${id}`, {}],
  ]) {
    const r = await other(method, url, opts);
    assert.ok([403, 404].includes(r.status), `${method} ${url} leaked: ${r.status}`);
  }
});

test('the daily cap stops the fourth interview but not the failed ones', async () => {
  const c = client();
  await signIn(c, 'capped@example.com');
  await c('POST', '/api/me/notice');
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const r = await c('POST', '/api/interviews', { json: { plan: [{ q: `Question ${i}?`, comp: 'teamwork' }] } });
    assert.equal(r.status, 201);
    ids.push(r.body.interview.id);
  }
  const fourth = await c('POST', '/api/interviews', { json: { plan: [{ q: 'Too many?', comp: 'teamwork' }] } });
  assert.equal(fourth.status, 429);
  assert.equal(fourth.body.code, 'daily_cap');
  assert.ok(fourth.body.cap.resetAt);

  // A failed interview does not count toward the cap.
  await c('PATCH', `/api/interviews/${ids[0]}`, { json: { status: 'failed' } });
  const again = await c('POST', '/api/interviews', { json: { plan: [{ q: 'Now it fits?', comp: 'teamwork' }] } });
  assert.equal(again.status, 201);
});

test('team accounts see every interview, including deleted ones, and can export', async () => {
  const team = client();
  const account = await signIn(team, 'team@example.com');
  assert.equal(account.role, 'team');
  assert.equal(account.isStaff, true);

  const list = await team('GET', '/api/team/interviews?deleted=all');
  assert.equal(list.status, 200);
  const deletedRows = list.body.items.filter(i => i.deleted);
  assert.ok(deletedRows.length >= 1, 'a user-deleted interview must still be listed');
  const emails = new Set(list.body.items.map(i => i.owner));
  assert.ok(emails.size >= 3, 'interviews from several users should be listed');

  const stats = await team('GET', '/api/team/stats');
  assert.equal(stats.status, 200);
  assert.ok(stats.body.interviewsStarted >= 5);
  assert.ok(stats.body.interviewsFailed >= 1);
  assert.equal(typeof stats.body.averageRating, 'number');

  const exported = await team('GET', '/api/team/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-disposition') || '', /attachment/);
  const parsed = JSON.parse(exported.raw);
  assert.ok(parsed.interviews.length >= 5);
  assert.ok(parsed.interviews.some(i => i.turns.length && i.report));
  assert.ok(!JSON.stringify(parsed).includes('fake-opus-bytes'), 'audio must not be in the export');

  // Staff can open a user-deleted interview in full.
  const delId = deletedRows[0].id;
  const open = await team('GET', `/api/interviews/${delId}`);
  assert.equal(open.status, 200);
  assert.equal(open.body.interview.deleted, true);

  const calls = await team('GET', `/api/interviews/${delId}/ai-calls`);
  assert.equal(calls.status, 200);
});

test('instructors are staff too, and staff are exempt from the cap', async () => {
  const ins = client();
  const account = await signIn(ins, 'teacher@example.com');
  assert.equal(account.role, 'instructor');
  await ins('POST', '/api/me/notice');
  for (let i = 0; i < 5; i++) {
    const r = await ins('POST', '/api/interviews', { json: { plan: [{ q: `Staff question ${i}?`, comp: 'teamwork' }] } });
    assert.equal(r.status, 201, 'staff must not hit the cap');
  }
});

test('a signed-out visitor gets the landing page, not an API error', async () => {
  const c = client();
  const r = await c('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.raw, /<title>/, 'the shell should be served');
});

test('sign out ends the session', async () => {
  const c = client();
  await signIn(c, 'leaver@example.com');
  const before = await c('GET', '/api/me');
  assert.equal(before.status, 200);
  await c('POST', '/api/auth/signout');
  const after = await c('GET', '/api/me');
  assert.equal(after.body.account, null);
});

test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('deleting an interview does not give the day back, and empty answers are refused', async () => {
  const c = client();
  await signIn(c, 'deleter@example.com');
  await c('POST', '/api/me/notice');
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const r = await c('POST', '/api/interviews', { json: { plan: [{ q: `Q${i}?`, comp: 'teamwork' }] } });
    ids.push(r.body.interview.id);
  }
  const empty = await c('PUT', `/api/interviews/${ids[0]}/turns`, { json: { ord: 0, qi: 0, kind: 'main', question: 'Q0?', answer: '   ' } });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.code, 'empty_answer');
  await c('DELETE', `/api/interviews/${ids[0]}`);
  const fourth = await c('POST', '/api/interviews', { json: { plan: [{ q: 'Sneaky?', comp: 'teamwork' }] } });
  assert.equal(fourth.status, 429, 'delete must not be a way around the cap');
});
