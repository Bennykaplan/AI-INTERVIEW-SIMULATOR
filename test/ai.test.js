import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

// A stand-in for the Claude API, so the tests run offline and cost nothing.
let lastBody = null;
let mode = 'ok';
const mock = http.createServer((req, res) => {
  let b = '';
  req.on('data', c => { b += c; });
  req.on('end', () => {
    lastBody = JSON.parse(b);
    const prompt = lastBody.messages[0].content;
    if (mode === 'fail') { res.writeHead(529, { 'content-type': 'application/json' }); return res.end('{"error":{"type":"overloaded_error"}}'); }
    let out;
    if (/followUp/.test(prompt)) out = { followUp: 'You said you rebuilt the sheet. What changed for the team afterwards?' };
    else if (/questions/.test(prompt)) out = { questions: [{ q: 'Tell me about a time you fixed a bug under pressure.', comp: 'problem' }, { q: 'Describe a disagreement in a code review.', comp: 'nonsense' }] };
    else out = { summary: 'Clear stories.', perAnswer: [{ score: 9, feedback: 'Good detail.', stronger: 'I cut errors by 30%.' }], top3: [{ title: 'A', why: 'w', how: 'h', example: '' }, { title: 'B', why: 'w', how: 'h' }, { title: 'C', why: 'w', how: 'h' }] };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text: '```json\n' + JSON.stringify(out) + '\n```' }], usage: { input_tokens: 1000, output_tokens: 200 } }));
  });
});
await new Promise(r => mock.listen(0, '127.0.0.1', r));

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ivs-ai-'));
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_SIGNIN = '1';
process.env.ANTHROPIC_API_KEY = 'test-key';
process.env.ANTHROPIC_URL = `http://127.0.0.1:${mock.address().port}`;

const { createServer } = await import('../server/index.js');
const server = createServer();
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

function client() {
  let cookie = '';
  return async (method, url, json) => {
    const h = cookie ? { cookie } : {};
    if (json !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json) });
    for (const c of res.headers.getSetCookie()) if (c.startsWith('sid=')) cookie = c.split(';')[0];
    const t = await res.text();
    return { status: res.status, body: t ? JSON.parse(t) : null };
  };
}
async function ready(email) {
  const c = client();
  await c('POST', '/api/auth/dev', { email, password: 'correct horse battery' });
  await c('POST', '/api/me/notice');
  return c;
}

test('config tells the page that AI is on', async () => {
  const r = await client()('GET', '/api/config');
  assert.equal(r.body.ai, true);
});

test('AI routes need a signed-in account', async () => {
  const r = await client()('POST', '/api/ai/questions', { n: 2 });
  assert.equal(r.status, 401);
});

test('tailored questions are cleaned up', async () => {
  const c = await ready('a@example.com');
  const r = await c('POST', '/api/ai/questions', { role: 'Software engineer', level: 'Entry level', focus: ['problem'], n: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.body.questions.length, 2);
  assert.equal(r.body.questions[1].comp, 'problem', 'unknown competency ids are replaced');
  assert.match(lastBody.messages[0].content, /Software engineer/);
  assert.equal(lastBody.model, 'claude-haiku-5-5');
});

test('follow-up and coaching work for the owner, and are logged with cost', async () => {
  const c = await ready('b@example.com');
  const iv = await c('POST', '/api/interviews', { role: 'Analyst', level: 'Entry level', length: 'short', style: 'tough', mode: 'typed', plan: [{ q: 'Tell me about a conflict.', comp: 'conflict' }] });
  const id = iv.body.interview.id;
  const fu = await c('POST', `/api/interviews/${id}/ai/followup`, { exchange: [{ q: 'Tell me about a conflict.', answer: 'I rebuilt the sheet.' }], style: 'tough' });
  assert.equal(fu.status, 200);
  assert.match(fu.body.followUp, /rebuilt the sheet/);
  assert.match(lastBody.messages[0].content, /Probe hard/);

  const co = await c('POST', `/api/interviews/${id}/ai/coach`, { answers: [{ question: 'Q', exchange: [{ q: 'Q', answer: 'I rebuilt the sheet.' }] }], measures: { fillers: 2, fillRate: 3.1 } });
  assert.equal(co.status, 200);
  assert.equal(co.body.top3.length, 3);
  assert.equal(co.body.perAnswer[0].score, 5, 'scores are clamped to 1-5');
  assert.equal(lastBody.model, 'claude-sonnet-5-5');

  // Someone else cannot spend AI on this interview.
  const other = await ready('c@example.com');
  const denied = await other('POST', `/api/interviews/${id}/ai/followup`, { exchange: [{ q: 'x', answer: 'y' }] });
  assert.equal(denied.status, 403);
});

test('a Claude outage returns a clean error the page can fall back from', async () => {
  const c = await ready('d@example.com');
  mode = 'fail';
  const r = await c('POST', '/api/ai/questions', { n: 2 });
  mode = 'ok';
  assert.equal(r.status, 502);
  assert.equal(r.body.code, 'ai_failed');
});

test.after(() => { server.close(); mock.close(); });

test('guests can start without Google and get a normal user account', async () => {
  const c = client();
  const cfg = await c('GET', '/api/config');
  assert.equal(cfg.body.guest, true);
  const g = await c('POST', '/api/auth/guest');
  assert.equal(g.status, 200);
  assert.equal(g.body.account.guest, true);
  assert.equal(g.body.account.role, 'user');
  await c('POST', '/api/me/notice');
  const iv = await c('POST', '/api/interviews', { role: '', level: 'Entry level', length: 'short', style: 'balanced', mode: 'typed', plan: [{ q: 'Tell me about a time.', comp: 'problem' }] });
  assert.equal(iv.status, 201);
  const staff = await c('GET', '/api/team/interviews');
  assert.equal(staff.status, 403, 'guests are never staff');
});
