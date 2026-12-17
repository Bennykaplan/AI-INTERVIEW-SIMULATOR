// AI routes. The browser sends structured data; the prompts are built here, so the
// endpoint cannot be used as a general-purpose chatbot on our API key.
import { config } from '../config.js';
import { askClaude } from '../ai.js';
import { route, bad } from '../http.js';
import { interviewFor, cleanText } from './shared.js';

const COMP_IDS = ['teamwork', 'conflict', 'failure', 'leadership', 'deadline', 'ambiguity', 'feedback',
  'initiative', 'prioritization', 'persuasion', 'customer', 'problem'];
const STYLE_TEXT = {
  friendly: 'Be warm and only follow up on clear gaps.',
  balanced: 'Act like a typical, fair hiring manager.',
  tough: 'Probe hard, like a demanding senior interviewer.',
};
const s = (v, max = 200) => cleanText(v, max).trim();

export const aiRoutes = [
  // Q: tailored question plan for a role and level.
  route('POST', '/api/ai/questions', async ctx => {
    const b = await ctx.jsonBody();
    const n = Math.min(7, Math.max(1, Number(b.n) || 5));
    const role = s(b.role, 80);
    const level = s(b.level, 40) || 'Entry level';
    const focus = (Array.isArray(b.focus) ? b.focus : []).filter(f => COMP_IDS.includes(f));
    const prompt = `You are preparing a realistic behavioral job interview.
Target role: ${role || 'not specified (general professional role)'}
Candidate level: ${level}
Focus areas requested: ${focus.join(', ') || 'none, choose a sensible mix for the role'}
Write exactly ${n} behavioral interview questions ("Tell me about a time..." style), each probing a different competency, in natural spoken English, under 30 words each.
Make them sound like a real interviewer for this role and level would ask them: refer to situations people in this role actually face, and keep them answerable from experience a ${level} candidate could have (school, jobs, projects or volunteering for entry level). Ask one thing per question.
Pick each competency id from: ${COMP_IDS.join(', ')}.
Return JSON only: {"questions":[{"q":"...","comp":"id"}]}`;
    // Setup allows 16 s, so the stronger model writes the questions.
    const out = await askClaude({ accountId: ctx.account.id, step: 'questions', prompt, tier: 'default', promptVersion: 'v2' });
    const questions = (out.questions || [])
      .filter(x => x && typeof x.q === 'string' && x.q.trim().length > 10)
      .slice(0, n)
      .map(x => ({ q: s(x.q, 300), comp: COMP_IDS.includes(x.comp) ? x.comp : 'problem' }));
    if (questions.length < n) throw bad('The AI returned too few questions.', 'ai_short');
    ctx.json(200, { questions });
  }, { auth: 'user', notice: 'required' }),

  // I3: one follow-up about what the candidate actually said, or none.
  route('POST', '/api/interviews/:id/ai/followup', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody();
    const exchange = (Array.isArray(b.exchange) ? b.exchange : []).slice(0, 4)
      .map(t => ({ q: s(t.q, 400), a: s(t.answer, 6000) })).filter(t => t.q && t.a);
    if (!exchange.length) throw bad('Nothing to follow up on yet.', 'empty');
    const style = STYLE_TEXT[b.style] ? b.style : 'balanced';
    const role = s(iv.role_target, 80);
    const prompt = `You are a ${style} behavioral interviewer${role ? ` hiring for a ${role} (${s(iv.level, 40)})` : ''}. ${STYLE_TEXT[style]}
The exchange so far for this question. The first line is the main question; any later ones are your earlier follow-ups:
${exchange.map(t => `Interviewer: ${t.q}\nCandidate: ${t.a}`).join('\n')}
The candidate's words come from browser speech-to-text, so some words may be misheard (missing punctuation, sound-alike words, run-on sentences). Work out what they most likely meant from context. Never quote a word that looks misheard, and never ask about something only a recognition error introduced.
${b.required
    ? `Ask ONE follow-up question. It MUST refer to something specific the candidate said: a name, a number, a decision or a claim, using their words. Prefer probing a real gap (missing result, unclear personal role, vague example).`
    : `Decide whether to ask ONE more follow-up. Ask only if there is still a real gap: missing result or impact, unclear personal role ("we" without "I"), vague with no concrete example, or a claim worth probing.`}
Rules: ask exactly one question, not two joined by "and". Do not repeat or rephrase a follow-up already asked above. Stay on the story they told; do not ask for a new example unless the answer had none. Sound natural spoken aloud, stay under 28 words, and give no feedback or praise.
Return JSON only: {"followUp": "question text"}${b.required ? '' : ' or {"followUp": null}'}`;
    const out = await askClaude({ accountId: ctx.account.id, interviewId: iv.id, step: 'followup', prompt, tier: 'quick', promptVersion: 'v2' });
    const fu = typeof out.followUp === 'string' && out.followUp.trim().length > 8 ? s(out.followUp, 300) : null;
    ctx.json(200, { followUp: fu });
  }, { auth: 'user', notice: 'required' }),

  // R: coaching notes for the report, grounded in the transcript and the measured numbers.
  route('POST', '/api/interviews/:id/ai/coach', async ctx => {
    const iv = await interviewFor(ctx, ctx.params.id, { write: true });
    const b = await ctx.jsonBody(512 * 1024);
    const answers = (Array.isArray(b.answers) ? b.answers : []).slice(0, 7).map(g => ({
      question: s(g.question, 400),
      exchange: (Array.isArray(g.exchange) ? g.exchange : []).slice(0, 4).map(t => ({ asked: s(t.q, 400), answer: s(t.answer, 6000) })),
    }));
    if (!answers.length) throw bad('No answers to review.', 'empty');
    const m = b.measures || {};
    const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);
    const role = s(iv.role_target, 80);
    const prompt = `You are an expert interview coach. A candidate just did a practice behavioral interview${role ? ` for a ${role} role (${s(iv.level, 40)})` : ''}. Transcripts are speech-to-text; ignore obvious recognition errors.
Measured on the candidate's device: ${num(m.fillers) ?? '?'} filler words (${num(m.fillRate) ?? '?'} per 100 words; most common: ${s(m.topFillers, 120) || 'none'}), ${num(m.longAnswers) ?? 0} overly long answers, ${m.voice ? `${num(m.pauses) ?? 0} pauses of 3+ seconds` : 'typed answers (no pause data)'}${num(m.wpm) ? `, pace ${num(m.wpm)} words per minute` : ''}.
Answers: ${JSON.stringify(answers)}
Give specific, honest, kind feedback that refers to what they actually said. Return JSON only:
{"summary":"2 sentences on overall performance",
 "perAnswer":[{"score":1-5,"feedback":"2 sentences: what worked and the single biggest gap","stronger":"a better first sentence for that answer, using their own story"}],
 "top3":[{"title":"imperative, under 8 words","why":"what you observed, citing their answers or the measurements","how":"a concrete technique to fix it","example":"a short quote from their transcript, or empty string"}]}
perAnswer must have exactly ${answers.length} items, in order. top3 must have exactly 3 items, most important first. Each top3 item must also have "answer": the 1-based number of the answer it is about.`;
    const out = await askClaude({ accountId: ctx.account.id, interviewId: iv.id, step: 'coach', prompt, tier: 'default' });
    if (!Array.isArray(out.top3) || out.top3.length < 3) throw bad('The AI coach returned an incomplete review.', 'ai_short');
    ctx.json(200, {
      summary: s(out.summary, 600),
      perAnswer: answers.map((_, i) => {
        const p = (out.perAnswer || [])[i] || {};
        return { score: Math.max(1, Math.min(5, Math.round(Number(p.score)) || 3)), feedback: s(p.feedback, 600), stronger: s(p.stronger, 300) };
      }),
      top3: out.top3.slice(0, 3).map(t => ({
        title: s(t.title, 80), why: s(t.why, 400), how: s(t.how, 400), ex: s(t.example, 200),
        answer: Number.isInteger(Number(t.answer)) && Number(t.answer) >= 1 && Number(t.answer) <= answers.length ? Number(t.answer) : 1,
      })),
    });
  }, { auth: 'user', notice: 'required' }),
];

export const aiEnabled = () => !!config.anthropicKey;
