// Measurement and feedback: pure functions over text and turn timing.
// Nothing here touches the DOM, the network or storage, so a saved interview can be
// re-analysed offline with a new prompt and compared with the stored report (spec D2).

export const LENGTHS = [
  {id:'short', n:3, b:'Quick', s:'3 questions · ~8 min'},
  {id:'std', n:5, b:'Standard', s:'5 questions · ~15 min'},
  {id:'long', n:7, b:'Full', s:'7 questions · ~25 min'}
];

export const STYLES = [
  {id:'friendly', b:'Friendly', s:'Warm, encouraging, fewer follow-ups', name:'Sam', title:'Team lead', maxFU:1, rate:1},
  {id:'balanced', b:'Balanced', s:'A typical hiring manager', name:'Jordan', title:'Hiring manager', maxFU:1, rate:1},
  {id:'tough', b:'Tough', s:'Probes hard, up to 2 follow-ups', name:'Alex', title:'Senior director', maxFU:2, rate:1.05}
];

export const COMPS = {
  teamwork:'Teamwork', conflict:'Conflict', failure:'Failure & learning', leadership:'Leadership', deadline:'Pressure & deadlines',
  ambiguity:'Ambiguity', feedback:'Feedback', initiative:'Initiative', prioritization:'Prioritization', persuasion:'Influence', customer:'Customer focus', problem:'Problem solving'
};

export const BANK = {
  teamwork:['Tell me about a time you worked on a team where something wasn\'t going well. What did you do?','Describe a time you had to rely on someone else to get your work done.'],
  conflict:['Tell me about a time you disagreed with a coworker or classmate. How did you handle it?','Describe a situation where you had to work with someone difficult.'],
  failure:['Tell me about a time you failed at something. What happened and what did you learn?','Describe a mistake you made at work or school and how you handled it.'],
  leadership:['Tell me about a time you led a group, even without a formal title.','Describe a time you had to motivate people who weren\'t excited about the work.'],
  deadline:['Tell me about a time you had to deliver something under a tight deadline.','Describe a time you were juggling too much at once. How did you get through it?'],
  ambiguity:['Tell me about a time you had to make progress without clear instructions.','Describe a decision you made without all the information you wanted.'],
  feedback:['Tell me about a time you received critical feedback. What did you do with it?','Describe a time you had to give someone difficult feedback.'],
  initiative:['Tell me about a time you went beyond what was asked of you.','Describe something you improved without anyone asking you to.'],
  prioritization:['Tell me about a time you had to choose between two important things. How did you decide?','Describe a time you had to say no to a request.'],
  persuasion:['Tell me about a time you convinced someone to see things your way.','Describe a time you had to get buy-in for an idea that people resisted.'],
  customer:['Tell me about a time you dealt with an unhappy customer, user or client.','Describe a time you put the needs of the people you serve first.'],
  problem:['Tell me about the hardest problem you\'ve solved recently. Walk me through how you approached it.','Describe a time you found the root cause of a problem others had missed.']
};

export const ROLE_HINTS = [
  [/engineer|developer|programmer|software|data|devops|\bit\b|tech/i, ['problem','ambiguity','teamwork','deadline','feedback']],
  [/manager|lead|director|supervisor|head/i, ['leadership','conflict','prioritization','feedback','persuasion']],
  [/sales|account|business dev|marketing|recruit/i, ['persuasion','customer','failure','initiative','deadline']],
  [/nurse|doctor|medical|health|care|therap/i, ['customer','deadline','teamwork','conflict','failure']],
  [/design|ux|product/i, ['customer','persuasion','ambiguity','feedback','prioritization']],
  [/teach|educat|tutor/i, ['feedback','conflict','initiative','customer','leadership']],
  [/analyst|finance|account|consult/i, ['problem','prioritization','persuasion','deadline','ambiguity']]
];

export const OPENERS = ['Thanks for making the time today. Let\'s jump in.','Great to meet you. I\'ll ask a few questions about your past experience.','Let\'s get started. Take your time with each answer.'];

export const TRANSITIONS = ['Thanks. Next question.','Got it. Let\'s move on.','Okay, thank you. Here\'s the next one.','Appreciate that. Moving on.'];

export const FILLERS = [
  ['um', /\b(u+m+|u+h+m+)\b/gi], ['uh', /\b(u+h+|e+r+|a+h+)\b/gi], ['like', /\blike\b(?!\s+(?:to|it|that|this|a|an|the|him|her|them|me|us|you|when|how|what)\b)/gi],
  ['you know', /\byou know\b(?!\s+(?:what|how|that|the|a|why|when|where))/gi], ['I mean', /\bi mean\b/gi], ['basically', /\bbasically\b/gi],
  ['actually', /\bactually\b/gi], ['literally', /\bliterally\b/gi], ['sort of', /\bsort of\b/gi], ['kind of', /\bkind of\b/gi],
  ['honestly', /\bhonestly\b/gi], ['so yeah', /\bso yeah\b/gi], ['right?', /\bright\?/gi], ['stuff like that', /\b(and )?(stuff|things) like that\b/gi]
];

export const PAUSE_MS = 3000;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function words(t) { return (t.match(/[A-Za-z0-9'’%$]+/g) || []); }

export function fillerCounts(t) {
  const c = {}; let total = 0;
  for (const [k, re] of FILLERS) { const m = t.match(re); if (m) { c[k] = m.length; total += m.length; } }
  return { c, total };
}

export function highlight(t) {
  let h = esc(t);
  const all = new RegExp(FILLERS.map(f => f[1].source).join('|'), 'gi');
  return h.replace(all, m => `<mark>${m}</mark>`);
}

export function starOf(t) {
  const s = t.toLowerCase();
  return {
    S: /\b(when i was|at my|last (year|summer|semester|spring|fall|month)|in my (last|previous|first|current)|we were|our team|there was|the (project|company|team|situation|class)|a few (months|years|weeks) ago|while (i was|working|interning))\b/.test(s),
    T: /\b(my (goal|job|role|task|responsibility)|i was (responsible|in charge|asked|tasked)|i needed to|i had to|we needed to|the goal was|needed to be)\b/.test(s),
    A: /\bi (built|created|decided|talked|spoke|met|led|organized|proposed|wrote|set up|started|reached out|scheduled|asked|analyzed|designed|implemented|reorganized|broke|split|prioritized|called|suggested|took|made|worked|focused|researched|tested|fixed|changed|convinced|explained|presented|delegated|coordinated|volunteered|learned|realized|went)\b/.test(s),
    R: /\b(as a result|in the end|ended up|the result|resulted|outcome|we (shipped|launched|delivered|finished|won|hit|met)|i (shipped|launched|delivered|finished|won)|increased|decreased|reduced|improved|saved|grew|cut|on time|got (an|a) (a|offer|promotion)|percent|%|learned|now i|since then|going forward)\b/.test(s)
  };
}

export function repetition(t) {
  const w = words(t.toLowerCase()); if (w.length < 40) return 0;
  const seen = new Map(); let rep = 0;
  for (let i = 0; i < w.length - 2; i++) { const g = w[i] + ' ' + w[i + 1] + ' ' + w[i + 2]; const n = (seen.get(g) || 0) + 1; seen.set(g, n); if (n > 1) rep++; }
  return rep / (w.length - 2);
}

export function analyzeTurn(turn) {
  const t = turn.answer || '';
  const w = words(t); const wc = w.length;
  const f = fillerCounts(t);
  const lower = t.toLowerCase();
  const iCount = (lower.match(/\b(i|i'm|i've|i'd|my|me)\b/g) || []).length;
  const weCount = (lower.match(/\b(we|we're|we've|our|us)\b/g) || []).length;
  const nums = (t.match(/\b\d+([.,]\d+)?\s*(%|percent|k|x|hours?|days?|weeks?|months?|people|users|customers|dollars)?\b|\$\d+|\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|fifty|hundred|thousand|million|half|double|twice)\b/gi) || []).length;
  const speakMs = turn.firstWordAt && turn.endedAt ? Math.max(1, turn.endedAt - turn.firstWordAt) : null;
  const pauseTotal = (turn.pauses || []).reduce((a, b) => a + b, 0);
  const wpm = turn.voice && speakMs && wc > 10 ? Math.round(wc / ((speakMs - pauseTotal * .5) / 60000)) : null;
  const durMs = turn.endedAt && turn.listenAt ? turn.endedAt - turn.listenAt : null;
  return {
    wc, fill: f, fillRate: wc ? f.total / wc * 100 : 0, star: starOf(t), iCount, weCount, nums, wpm, durMs,
    latency: turn.voice && turn.firstWordAt && turn.listenAt ? turn.firstWordAt - turn.listenAt : null,
    pauses: turn.pauses || [], rep: repetition(t)
  };
}

export function scoreGroup(g) {
  // g: main turn + its follow-ups combined
  const text = g.turns.map(t => t.answer).join(' ');
  const st = starOf(text);
  const starN = ['S', 'T', 'A', 'R'].filter(k => st[k]).length;
  const wc = g.turns.reduce((a, t) => a + t.a.wc, 0);
  const main = g.turns[0].a;
  const own = (main.iCount + main.weCount) ? main.iCount / (main.iCount + main.weCount) : 0.5;
  const spec = Math.min(1, (g.turns.reduce((a, t) => a + t.a.nums, 0) >= 1 ? .5 : 0) + Math.min(.5, wc / 300));
  let conc = 1;
  if (main.wc > 330 || (main.durMs && main.durMs > 150000)) conc = .45;
  else if (main.wc < 50) conc = .35;
  else if (main.wc < 90) conc = .7;
  conc -= Math.min(.3, main.rep * 3);
  const raw = .38 * (starN / 4) + .24 * spec + .2 * Math.min(1, own * 1.4) + .18 * Math.max(0, conc);
  const score5 = Math.max(1, Math.min(5, Math.round((1 + raw * 4) * 2) / 2));
  return { st, starN, own, spec, conc, score5, wc };
}

export function buildReport(s) {
  const turns = s.turns.filter(t => t.answer && t.answer.trim());
  turns.forEach(t => t.a = analyzeTurn(t));
  const groups = [];
  for (const t of turns) { let g = groups.find(x => x.qi === t.qi); if (!g) { g = { qi: t.qi, comp: s.plan[t.qi].comp, q: s.plan[t.qi].q, turns: [] }; groups.push(g); } g.turns.push(t); }
  groups.forEach(g => { g.turns.sort((a, b) => (a.kind === 'main' ? -1 : 1) - (b.kind === 'main' ? -1 : 1)); g.sc = scoreGroup(g); });
  const allText = turns.map(t => t.answer).join(' ');
  const wc = words(allText).length;
  const f = fillerCounts(allText);
  const voiceTurns = turns.filter(t => t.voice);
  const pauses = voiceTurns.flatMap(t => t.pauses || []);
  const lat = voiceTurns.map(t => t.a.latency).filter(x => x != null);
  const wpms = voiceTurns.map(t => t.a.wpm).filter(x => x && x > 40 && x < 320);
  const mains = groups.map(g => g.turns[0]);
  const long = mains.filter(t => t.a.wc > 330 || (t.a.durMs && t.a.durMs > 150000));
  const short = mains.filter(t => t.a.wc < 50);
  const qual = groups.length ? groups.reduce((a, g) => a + g.sc.score5, 0) / groups.length : 0;
  const fillRate = wc ? f.total / wc * 100 : 0;
  const avgWpm = wpms.length ? Math.round(wpms.reduce((a, b) => a + b, 0) / wpms.length) : null;
  const avgLat = lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null;
  // overall /100
  let overall = (qual - 1) / 4 * 70;
  overall += Math.max(0, 12 - fillRate * 2);
  overall += long.length ? Math.max(0, 8 - long.length * 4) : 8;
  overall += voiceTurns.length ? Math.max(0, 10 - pauses.length * 1.5) : 7;
  overall -= Math.min(15, (s.plan.length - groups.length) * 5);
  overall = Math.round(Math.max(5, Math.min(100, overall)));
  const rep = { date: Date.now(), role: s.role, level: s.level, style: s.style.id, mode: s.mode, plan: s.plan, groups, wc, f, fillRate, pauses, avgLat, avgWpm, long, short, qual, overall, totalQ: s.plan.length, durMs: Date.now() - s.started, voice: voiceTurns.length > 0 };
  rep.fixes = localFixes(rep);
  return rep;
}

export function quoteFrom(t, re) { const m = t.match(new RegExp(re.source, 'i')); if (!m) return ''; const i = m.index; const s = t.slice(Math.max(0, i - 40), i + 60).replace(/^\S*\s/, '').replace(/\s\S*$/, ''); return '…' + s + '…'; }

export function localFixes(r) {
  const out = [];
  const n = r.groups.length;
  const noR = r.groups.filter(g => !g.sc.st.R);
  if (noR.length) out.push({ sev: noR.length / n * 3 + .5, title: 'Finish every story with a result', why: `${noR.length} of ${n} answers never said how things turned out.`, how: 'End with one sentence of outcome ("As a result, we shipped two days early and cut support tickets by 30%") and one of what you learned.', ex: noR[0].turns[0].answer.slice(-110) ? '…' + noR[0].turns[0].answer.slice(-110).replace(/^\S*\s/, '') : '' });
  if (r.fillRate >= 3) { const top = Object.entries(r.f.c).sort((a, b) => b[1] - a[1])[0]; out.push({ sev: Math.min(3.5, r.fillRate / 2.5), title: 'Cut the filler words', why: `${r.f.total} fillers, about ${r.fillRate.toFixed(1)} per 100 words. Your most common was "${top[0]}" (${top[1]}×).`, how: 'When you feel a filler coming, pause silently instead. A one-second pause sounds confident; "um" sounds unsure. Practice one answer slowly and record yourself.', ex: quoteFrom(r.groups.map(g => g.turns.map(t => t.answer).join(' ')).join(' '), FILLERS.find(x => x[0] === top[0])[1]) });
  }
  if (r.long.length) out.push({ sev: r.long.length / n * 3 + .8, title: 'Stop rambling: aim for 90 seconds', why: `${r.long.length} answer${r.long.length > 1 ? 's ran' : ' ran'} over about 2.5 minutes or 330 words.`, how: 'Keep the situation to 2 sentences, spend most of your time on what you did, then land the result. Stop talking once you\'ve said it; let the interviewer ask for more.', ex: '' });
  const rep = r.groups.filter(g => g.turns[0].a.rep > .06);
  if (rep.length) out.push({ sev: 1.2, title: 'Avoid repeating yourself', why: 'Some phrases came up several times in the same answer, which makes it feel longer than it is.', how: 'Decide your one key point before you start, say it once clearly, and move on.', ex: '' });
  if (r.short.length) out.push({ sev: r.short.length / n * 2.5 + .5, title: 'Give a real, specific example', why: `${r.short.length} answer${r.short.length > 1 ? 's were' : ' was'} under 50 words, too thin to show what you can do.`, how: 'Pick one specific moment ("Last March, at my campus job…") rather than describing what you generally do.', ex: r.short[0].answer.slice(0, 110) });
  const lowOwn = r.groups.filter(g => g.turns[0].a.weCount > g.turns[0].a.iCount && g.turns[0].a.weCount >= 3);
  if (lowOwn.length) out.push({ sev: lowOwn.length / n * 2.5 + .3, title: 'Say "I", not just "we"', why: `In ${lowOwn.length} answer${lowOwn.length > 1 ? 's' : ''}, it was hard to tell what you personally did.`, how: 'Credit the team once, then switch to "I": "I set up the schedule, I talked to the client…" Interviewers are hiring you, not the team.', ex: quoteFrom(lowOwn[0].turns[0].answer, /\bwe\b/i) });
  const noNum = r.groups.filter(g => g.turns.every(t => t.a.nums === 0));
  if (noNum.length >= Math.ceil(n / 2)) out.push({ sev: noNum.length / n * 1.8, title: 'Add numbers to show impact', why: `${noNum.length} of ${n} answers had no numbers at all.`, how: 'Quantify something: how many people, how much time, what percentage, what deadline. Even estimates ("roughly 40 customers") make results believable.', ex: '' });
  const noS = r.groups.filter(g => !g.sc.st.S);
  if (noS.length >= Math.ceil(n / 2)) out.push({ sev: noS.length / n * 1.3, title: 'Set the scene first', why: `${noS.length} answers jumped in without saying where and when this happened.`, how: 'Open with one sentence of context: "At my internship last summer, our team was two weeks behind on…"', ex: '' });
  const longPauses = r.pauses.filter(p => p > 5000);
  if (r.pauses.length >= 3 || longPauses.length) out.push({ sev: Math.min(2.5, r.pauses.length * .5 + longPauses.length * .6), title: 'Smooth out long pauses', why: `${r.pauses.length} pauses of 3+ seconds${longPauses.length ? `, ${longPauses.length} over 5 seconds` : ''}.`, how: 'Have 4–5 stories ready that you can adapt to any question. If you need time, say "Let me think of the best example" rather than going silent.', ex: '' });
  if (r.avgLat != null && r.avgLat > 6000) out.push({ sev: 1.4, title: 'Start your answers sooner', why: `On average you took ${(r.avgLat / 1000).toFixed(1)} seconds to begin.`, how: 'Buy time naturally by restating the question: "A time I handled a tight deadline… yes, at my campus job last spring…"', ex: '' });
  if (r.avgWpm && (r.avgWpm > 185 || r.avgWpm < 105)) out.push({ sev: 1.3, title: r.avgWpm > 185 ? 'Slow down' : 'Pick up the pace a little', why: `You spoke at about ${r.avgWpm} words per minute. A comfortable range is 120–170.`, how: r.avgWpm > 185 ? 'Pause at the end of each sentence and breathe. Nerves speed people up.' : 'Prepare your stories so you aren\'t composing them live; it naturally lifts your pace.', ex: '' });
  if (r.groups.length < r.totalQ) out.push({ sev: .9, title: 'Answer every question', why: `You answered ${r.groups.length} of ${r.totalQ} questions.`, how: 'In a real interview, skipping isn\'t an option. Even a partial example beats none: practice the ones you skipped.', ex: '' });
  out.sort((a, b) => b.sev - a.sev);
  const polish = [
    { title: 'Tighten your opening line', why: 'Your answers were solid. The next step is a sharper first sentence.', how: 'Lead with a one-line headline ("The short version: I turned around a late project by re-splitting the work") before the details.', ex: '' },
    { title: 'Connect it to the role', why: 'Strong answers end by linking the story to the job.', how: `Close with one line like "That's the kind of ownership I'd bring to this ${r.role || 'role'}."`, ex: '' },
    { title: 'Prepare a story bank', why: 'You\'ll face questions you haven\'t practiced.', how: 'Write down 6 stories (a win, a failure, a conflict, leadership, a deadline, feedback) and practice each in under 2 minutes.', ex: '' }
  ];
  for (const p of polish) if (out.length < 3) out.push(p);
  return out.slice(0, 3);
}
