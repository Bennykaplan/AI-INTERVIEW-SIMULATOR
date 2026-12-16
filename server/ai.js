// Claude, called from the server only. The browser never sees the API key.
// Every call is logged in ai_calls (step, model, time, estimated cost, error),
// which is what the team view's "AI calls / cost" columns already read.
import { config } from './config.js';
import { run } from './db.js';
import { HttpError } from './http.js';

// USD per million tokens, for the cost column. Rough list prices; override with env if they change.
const PRICE = {
  quick: { in: Number(process.env.PRICE_QUICK_IN || 1), out: Number(process.env.PRICE_QUICK_OUT || 5) },
  default: { in: Number(process.env.PRICE_DEFAULT_IN || 3), out: Number(process.env.PRICE_DEFAULT_OUT || 15) },
};

const usage = new Map(); // account id -> { day, n }
let site = { day: '', n: 0 };
function allow(accountId) {
  const day = new Date().toISOString().slice(0, 10);
  if (site.day !== day) site = { day, n: 0 };
  if (site.n >= config.aiGlobalDailyCalls) return false;
  site.n++;
  const u = usage.get(accountId);
  if (!u || u.day !== day) { usage.set(accountId, { day, n: 1 }); return true; }
  if (u.n >= config.aiDailyCalls) return false;
  u.n++;
  return true;
}

function extractJSON(text) {
  const t = String(text).replace(/```(?:json)?/g, '').trim();
  const s = t.indexOf('{');
  const e = t.lastIndexOf('}');
  if (s < 0 || e < s) throw new Error('no JSON in reply');
  return JSON.parse(t.slice(s, e + 1));
}

/**
 * Ask Claude for one JSON object.
 * @returns the parsed object. Throws HttpError 503 when AI is off, 429 at the limit, 502 on failure.
 */
export async function askClaude({ accountId, interviewId = null, step, prompt, tier = 'quick', promptVersion = 'v1' }) {
  if (!config.anthropicKey) throw new HttpError(503, 'The AI interviewer is not configured on this server.', { code: 'ai_off' });
  if (!allow(accountId)) throw new HttpError(429, 'You have used today\'s AI allowance. The built-in interviewer will take over.', { code: 'ai_limit' });
  const model = tier === 'quick' ? config.modelQuick : config.modelDefault;
  const started = Date.now();
  let output = '';
  let error = null;
  let cost = 0;
  try {
    const deadline = started + (tier === 'quick' ? 15000 : 55000);
    let res, data;
    // Spec: on an AI error, retry once. A timeout is not retried: the deadline already passed.
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), Math.max(1000, deadline - Date.now()));
      try {
        res = await fetch(config.anthropicUrl, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify({
            model,
            max_tokens: tier === 'quick' ? 500 : 2500,
            system: 'You are part of an interview practice app. Reply with one valid JSON object and nothing else.',
            messages: [{ role: 'user', content: prompt }],
          }),
        });
      } catch (e) {
        if (e.name === 'AbortError' || attempt > 0) throw e;
        continue;
      } finally { clearTimeout(timer); }
      data = await res.json().catch(() => ({}));
      if (res.ok || attempt > 0 || !(res.status >= 500 || res.status === 429) || deadline - Date.now() < 2000) break;
    }
    if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(data.error && data.error.type) || 'error'}`);
    output = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const p = PRICE[tier === 'quick' ? 'quick' : 'default'];
    if (data.usage) cost = (data.usage.input_tokens * p.in + data.usage.output_tokens * p.out) / 1e6;
    return extractJSON(output);
  } catch (e) {
    error = e.name === 'AbortError' ? 'timeout' : String(e.message || e).slice(0, 300);
    console.error('[ai]', step, error);
    throw new HttpError(502, 'The AI interviewer did not answer in time. The built-in interviewer will take over.', { code: 'ai_failed' });
  } finally {
    try {
      await run('INSERT INTO ai_calls (interview_id, step, prompt_version, model, input, output, ms, cost_usd, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        interviewId, step, promptVersion, model, prompt.slice(0, 20000), output.slice(0, 20000), Date.now() - started, cost, error);
    } catch (e) { console.error('[ai] could not log call', e.message); }
  }
}
