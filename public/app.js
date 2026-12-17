/* AI Interview Simulator — the page controller.
 * Everything measured or judged comes from ./analyzer.js; this file talks to the API,
 * runs the interview, and draws the screens. */

import {
  LENGTHS, STYLES, COMPS, BANK, ROLE_HINTS, OPENERS, TRANSITIONS, FILLERS, PAUSE_MS,
  words, fillerCounts, highlight, analyzeTurn, buildReport, quoteFrom, localFixes,
  measuresOf, answerNote,
} from './analyzer.js';

/* ---------------- small helpers ---------------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const fmtTime = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const when = iso => {
  if (!iso) return '';
  // SQLite gives 'YYYY-MM-DD HH:MM:SS' in UTC; the API also sends real ISO strings.
  const d = /Z$|[+-]\d\d:?\d\d$/.test(iso) ? new Date(iso) : new Date(iso.replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

function showErr(id, msg) {
  const e = $('#' + id);
  if (!e) return;
  if (!msg) { e.style.display = 'none'; e.textContent = ''; return; }
  e.textContent = msg; e.style.display = 'block';
}
function busy(on, msg, sub) {
  $('#busy').classList.toggle('on', !!on);
  if (msg) $('#busyMsg').textContent = msg;
  $('#busySub').textContent = sub || '';
}

/* ---------------- API ---------------- */
class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
async function request(method, path, { json, body, headers = {} } = {}) {
  const h = { ...headers };
  let payload = body;
  if (json !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(json); }
  let res;
  try { res = await fetch(path, { method, headers: h, body: payload, credentials: 'same-origin' }); }
  catch { throw new ApiError(0, 'The server could not be reached. Check your connection and try again.', 'offline'); }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    if (res.status === 401) signedOut();
    throw new ApiError(res.status, (data && data.error) || 'That did not work. Try again.', (data && data.code) || 'error');
  }
  return data;
}
const api = {
  get: p => request('GET', p),
  post: (p, json) => request('POST', p, { json }),
  put: (p, json) => request('PUT', p, { json }),
  patch: (p, json) => request('PATCH', p, { json }),
  del: p => request('DELETE', p),
  rawPut: (p, body, type) => request('PUT', p, { body, headers: { 'content-type': type } }),
};

/* ---------------- state ---------------- */
let cfg = { dailyCap: 3, devSignin: false, googleClientId: null, ai: false, guest: false };
let account = null;
const settings = Object.assign(
  { role: '', level: 'Entry level', len: 'std', style: 'balanced', focus: [], mode: 'voice', speakQ: true, autoListen: true, coach: false },
  JSON.parse(localStorage.getItem('ivs.settings') || '{}'));
let current = 'signin';
let iv = null;
let viewing = null;      // interview id whose report is on screen
let capInfo = null;      // { cap, used, left, resetAt }

/* ---------------- routing ---------------- */
function go(view) {
  // A1: nothing beyond the sign-in page and the notice works signed out.
  if (!account && view !== 'signin') return showSignin();
  if (account && !account.noticeAccepted && view !== 'notice' && view !== 'signin') return showNotice();
  if (view === 'team' && !account.isStaff) view = 'home';
  if (current === 'interview' && view !== 'interview' && iv && !iv.done) {
    if (!confirmLeave()) return;
  }
  current = view;
  $$('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + view));
  $$('nav.tabs button').forEach(b => b.classList.toggle('on', b.dataset.go === view));
  if (view === 'history') loadHistory();
  if (view === 'home') loadHome();
  if (view === 'setup') {
    paintCap(); if (!capInfo) refreshCap();
    const bn = $('#browserNote');
    if (bn) { const ok = mic.available() && navigator.mediaDevices; bn.style.display = ok ? 'none' : 'block'; bn.textContent = ok ? '' : micErrorMsg('unsupported'); }
  }
  if (view === 'team') loadTeam();
  window.scrollTo(0, 0);
}
let leaveArmed = false;
function confirmLeave() {
  if (leaveArmed) { leaveArmed = false; stopAll(); if (iv) iv.done = true; return true; }
  leaveArmed = true;
  showErr('ivErr', 'You are in the middle of an interview. Click that link again to leave it (your answers are already saved), or press "End and get feedback".');
  setTimeout(() => { leaveArmed = false; }, 6000);
  return false;
}
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]');
  if (!g) return;
  e.preventDefault();
  go(g.dataset.go);
});

/* ---------------- auth ---------------- */
function paintAccount() {
  const chip = $('#acctChip');
  const out = $('#signOutBtn');
  if (account) {
    chip.textContent = account.guest ? 'Guest' : `${account.email}${account.isStaff ? ' · ' + account.role : ''}`;
    out.hidden = false;
    $('#navTeam').hidden = !account.isStaff;
  } else {
    chip.textContent = '';
    out.hidden = true;
    $('#navTeam').hidden = true;
  }
}
function signedOut() {
  account = null;
  paintAccount();
  if (current !== 'signin') showSignin();
}
function showSignin() {
  stopAll();
  go('signin');
  showErr('signinErr', '');
  $('#gsiWrap').style.display = cfg.googleClientId ? '' : 'none';
  $('#devWrap').style.display = cfg.devSignin ? '' : 'none';
  $('#guestWrap').style.display = cfg.guest ? '' : 'none';
  if (cfg.googleClientId) mountGoogleButton();
  else if (!cfg.devSignin && !cfg.guest) showErr('signinErr', 'Sign-in is temporarily unavailable. Please try again in a few minutes.');
}
function showNotice() { go('notice'); $('#noticeOk').checked = false; $('#noticeBtn').disabled = true; }

async function onSignedIn(a) {
  account = a;
  paintAccount();
  if (!a.noticeAccepted) showNotice();
  else go('home');
}

let gsiLoaded = false;
function loadGis() {
  if (gsiLoaded) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => { gsiLoaded = true; resolve(); };
    s.onerror = () => reject(new Error('Google sign-in could not load. Check your connection or sign in another way.'));
    document.head.appendChild(s);
  });
}
async function mountGoogleButton() {
  $('#gsiHint').textContent = 'Loading Google sign-in…';
  try {
    await loadGis();
    window.google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      callback: async r => {
        showErr('signinErr', '');
        try {
          const out = await api.post('/api/auth/google', { credential: r.credential });
          await onSignedIn(out.account);
        } catch (e) { showErr('signinErr', e.message); }
      },
    });
    window.google.accounts.id.renderButton($('#gsiButton'), { theme: 'filled_blue', size: 'large', text: 'signin_with', shape: 'pill' });
    $('#gsiHint').textContent = 'Any Google account works. No invitation needed.';
  } catch (e) {
    $('#gsiHint').textContent = '';
    showErr('signinErr', e.message);
  }
}

$('#devForm').addEventListener('submit', async e => {
  e.preventDefault();
  showErr('signinErr', '');
  const btn = $('#devBtn');
  btn.disabled = true;
  try {
    const out = await api.post('/api/auth/dev', { email: $('#devEmail').value.trim(), password: $('#devPass').value });
    await onSignedIn(out.account);
  } catch (err) { showErr('signinErr', err.message); }
  finally { btn.disabled = false; }
});

$('#guestBtn').addEventListener('click', async () => {
  showErr('signinErr', '');
  const btn = $('#guestBtn');
  btn.disabled = true;
  try {
    const out = await api.post('/api/auth/guest');
    await onSignedIn(out.account);
  } catch (err) { showErr('signinErr', err.message); }
  finally { btn.disabled = false; }
});

$('#signOutBtn').addEventListener('click', async () => {
  try { await api.post('/api/auth/signout'); } catch { /* already gone */ }
  signedOut();
});

$('#noticeOk').addEventListener('change', e => { $('#noticeBtn').disabled = !e.target.checked; });
$('#noticeBtn').addEventListener('click', async () => {
  if (!$('#noticeOk').checked) return;
  showErr('noticeErr', '');
  try {
    const out = await api.post('/api/me/notice');
    account = out.account;
    paintAccount();
    go('setup');
  } catch (e) { showErr('noticeErr', e.message); }
});
$('#noticeOut').addEventListener('click', async () => {
  try { await api.post('/api/auth/signout'); } catch { /* ignore */ }
  signedOut();
});

/* ---------------- speech out ---------------- */
let ttsToken = 0;
function pickVoice() {
  const vs = window.speechSynthesis ? speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)) : [];
  return vs.find(v => /google|samantha|aria|natural|neural/i.test(v.name)) || vs[0] || null;
}
function speak(text) {
  return new Promise(resolve => {
    const token = ++ttsToken;
    const engine = 'speechSynthesis' in window ? speechSynthesis : null;
    if (!settings.speakQ || !engine) { setTimeout(resolve, 700); return; }
    // No voices installed (headless, or a locked-down machine): do not wait for audio that will never come.
    let voices = [];
    try { voices = engine.getVoices() || []; } catch { voices = []; }
    if (!voices.length) { setTimeout(resolve, 700); return; }
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice();
      if (v) u.voice = v;
      u.rate = 0.98; u.pitch = 1;
      let done = false;
      const end = () => { if (done) return; done = true; $('#ivr').classList.remove('talking'); resolve(); };
      u.onend = end; u.onerror = end;
      $('#ivr').classList.add('talking');
      speechSynthesis.speak(u);
      // Never let a stuck speech engine hold the interview: give the line a generous
      // read time, then move on. A silent interviewer is better than a frozen screen.
      setTimeout(() => { if (token === ttsToken && !done) end(); }, Math.min(15000, 1200 + text.length * 80));
    } catch { resolve(); }
  });
}
function stopSpeaking() {
  ttsToken++;
  $('#ivr').classList.remove('talking');
  try { speechSynthesis.cancel(); } catch { /* no engine */ }
}

/* ---------------- speech in ---------------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isSafari = /^((?!chrome|chromium|crios|edg|android).)*safari/i.test(navigator.userAgent);
const mic = {
  rec: null, on: false, wantOn: false, engine: 'none', finalText: '', interim: '',
  onUpdate: null, onActivity: null, onError: null,
  available() { return !!SR; },
  text() { return (this.finalText + (this.interim ? ' ' + this.interim : '')).replace(/\s+/g, ' ').trim(); },
  reset() { this.finalText = ''; this.interim = ''; },
  async start() {
    try { return await this.startOnce(); }
    catch (e) {
      // Safari sometimes refuses the first recognizer of a page ("service-not-allowed") and accepts
      // a fresh one a moment later, so try once more before reporting it.
      if (!e || e.code !== 'service') throw e;
      await sleep(600);
      return this.startOnce();
    }
  },
  async startOnce() {
    if (!SR) throw { code: 'unsupported' };
    const r = new SR();
    this.rec = r; this.wantOn = true;
    r.lang = 'en-US'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    let started = false;
    let failStart = null;
    r.onresult = ev => {
      let fin = '', inter = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) fin += res[0].transcript; else inter += res[0].transcript;
      }
      if (fin) { this.finalText += (this.finalText ? ' ' : '') + fin.trim(); this.interim = inter.trim(); }
      else this.interim = inter.trim();
      this.onActivity && this.onActivity();
      this.onUpdate && this.onUpdate();
    };
    r.onerror = ev => {
      const code = ev.error === 'not-allowed' ? 'denied' : ev.error === 'service-not-allowed' ? 'service'
        : ev.error === 'no-speech' ? 'nospeech' : ev.error === 'audio-capture' ? 'nomic' : ev.error;
      const detail = ev.message || '';
      if (!started) { this.on = false; this.wantOn = false; if (failStart) failStart({ code, detail }); return; }
      if (code === 'nospeech' || code === 'aborted') return;   // onend restarts it
      this.on = false; this.wantOn = false;
      this.onError && this.onError({ code, detail });
    };
    r.onend = () => {
      if (this.interim) { this.finalText += (this.finalText ? ' ' : '') + this.interim.trim(); this.interim = ''; this.onUpdate && this.onUpdate(); }
      if (this.wantOn && this.rec === r) {
        // Recognition ends on its own (silence, Safari after each phrase, Chrome after ~60 s). Keep listening
        // until Done; Safari often refuses to restart the same object, so fall back to a fresh one.
        try { r.start(); return; } catch { /* use a new recognizer */ }
        this.start().catch(e => { this.on = false; this.wantOn = false; this.onError && this.onError({ code: (e && e.code) || 'stopped' }); });
        return;
      }
      this.on = false;
    };
    await new Promise((resolve, reject) => {
      failStart = reject;
      r.onstart = () => { started = true; resolve(); };
      try { r.start(); } catch (e) { reject({ code: 'failed' }); }
      setTimeout(() => { if (!started) { try { r.abort(); } catch { /* noop */ } reject({ code: 'timeout' }); } }, 6000);
    });
    this.on = true;
  },
  async stop() {
    this.wantOn = false;
    if (this.rec) { const r = this.rec; try { r.stop(); } catch { /* noop */ } await sleep(300); this.rec = null; }
    if (this.interim) { this.finalText += (this.finalText ? ' ' : '') + this.interim.trim(); this.interim = ''; }
    this.on = false;
  },
};
function micErrorMsg(code, detail) {
  const msg = ({
    denied: 'Microphone access is blocked, so the interview cannot start. To allow it: click the lock or settings icon at the left of the address bar, set Microphone to Allow, then reload the page. On a Mac, also check System Settings → Privacy & Security → Microphone and switch your browser on.',
    unsupported: 'This browser cannot transcribe speech, so the interview cannot start here. Use a current version of Chrome, Edge or Safari on a laptop or desktop.',
    nomic: 'No microphone was found. Plug one in (or turn on your headset), then press Test microphone.',
    service: isSafari
      ? 'Safari would not start speech-to-text. Quit Safari completely (⌘Q, not just the tab), reopen it and try again. If it still fails, check System Settings → Privacy & Security → Speech Recognition and switch Safari on, and make sure Keyboard → Dictation is on. Chrome and Edge work without any of these settings.'
      : 'Speech-to-text is turned off in this browser. Use current Chrome, Edge or Safari.',
    network: navigator.brave
      ? 'Brave does not include speech-to-text. Use Chrome, Edge or Safari.'
      : 'Speech-to-text needs an internet connection and could not reach its service. Check your connection and press the mic again.',
    stopped: 'The microphone stopped listening. Press the mic to continue. Your words so far are kept.',
    timeout: 'The microphone did not start in time. Press the mic again.',
    failed: 'The microphone could not start. Press the mic again.',
    nospeech: 'Nothing was heard. Press the mic and start talking.',
  })[code] || 'The microphone stopped working. Press the mic to start again.';
  // The browser's own reason (Safari gives one) makes a report from a user diagnosable.
  return detail ? `${msg} (Browser said: ${detail})` : msg;
}

/* Answer audio: recorded alongside the transcript so each answer can be played back (H2). */
const rack = {
  mr: null, chunks: [], stream: null, ord: null, mime: '',
  supported() { return !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); },
  async start(ord) {
    if (!this.supported()) return false;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const mime = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
      this.mr = mime ? new MediaRecorder(this.stream, { mimeType: mime }) : new MediaRecorder(this.stream);
      this.mime = this.mr.mimeType || 'audio/webm';
      this.chunks = []; this.ord = ord;
      this.mr.ondataavailable = e => { if (e.data && e.data.size) this.chunks.push(e.data); };
      this.mr.start(1000);
      return true;
    } catch { this.discard(); return false; }
  },
  async stop() {
    const mr = this.mr;
    if (!mr) return null;
    const blob = await new Promise(resolve => {
      mr.onstop = () => resolve(new Blob(this.chunks, { type: this.mime || 'audio/webm' }));
      try { mr.stop(); } catch { resolve(null); }
      setTimeout(() => resolve(new Blob(this.chunks, { type: this.mime || 'audio/webm' })), 3000);
    });
    this.discard();
    return blob && blob.size > 1200 ? blob : null;
  },
  discard() {
    try { if (this.mr && this.mr.state !== 'inactive') this.mr.stop(); } catch { /* noop */ }
    try { this.stream && this.stream.getTracks().forEach(t => t.stop()); } catch { /* noop */ }
    this.mr = null; this.stream = null; this.chunks = [];
  },
};

/** Prove the microphone works before an interview can start. Returns an error code or null. */
async function checkMicrophone() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'unsupported';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(t => t.stop());
    return null;
  } catch (e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return 'denied';
    if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) return 'nomic';
    return 'failed';
  }
}

/* ---------------- setup form ---------------- */
$('#lenOpts').innerHTML = LENGTHS.map(l => `<label class="opt"><input type="radio" name="len" value="${l.id}"><span><b>${l.b}</b><small>${l.s}</small></span></label>`).join('');
$('#focusChips').innerHTML = Object.entries(COMPS).map(([k, v]) => `<label><input type="checkbox" name="focus" value="${k}"><span>${v}</span></label>`).join('');

function settingsToForm() {
  $('#role').value = settings.role;
  $('#level').value = settings.level;
  $$('input[name=len]').forEach(i => { i.checked = i.value === settings.len; });
  $$('input[name=focus]').forEach(i => { i.checked = settings.focus.includes(i.value); });
  $('#speakQ').checked = settings.speakQ;
  $('#autoListen').checked = settings.autoListen;
}
function formToSettings() {
  settings.role = $('#role').value.trim().slice(0, 80);
  settings.level = $('#level').value;
  settings.len = ($$('input[name=len]').find(i => i.checked) || {}).value || 'std';
  settings.style = 'balanced';
  settings.focus = $$('input[name=focus]').filter(i => i.checked).map(i => i.value);
  settings.mode = 'voice';
  settings.speakQ = $('#speakQ').checked;
  settings.autoListen = $('#autoListen').checked;
  settings.coach = false; // F1/I5: no feedback or scores during the interview
  localStorage.setItem('ivs.settings', JSON.stringify(settings));
}
settingsToForm();

function paintCap() {
  const el = $('#capNote');
  if (!el) return;
  if (!capInfo) { el.style.display = 'none'; return; }
  const left = capInfo.left;
  el.style.display = 'block';
  el.className = left ? 'note small' : 'note small err';
  el.textContent = left
    ? `${left} of ${capInfo.cap} interviews left today. Resets ${when(capInfo.resetAt)}.`
    : `You have used all ${capInfo.cap} interviews for today. The next one unlocks ${when(capInfo.resetAt)}.`;
  $('#startBtn').disabled = !left;
}
async function refreshCap() {
  try { const out = await api.get('/api/interviews'); capInfo = out.cap; } catch { /* staff or offline */ }
  paintCap();
}

/* microphone check (S4) */
let testing = false;
/* A live level bar, straight from the microphone, so the user sees their voice is picked up (S4)
 * even before (or without) any words being transcribed. */
const meter = {
  stream: null, ctx: null, raf: 0, peak: 0,
  async start() {
    this.stop();
    this.peak = 0;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    try { await this.ctx.resume(); } catch { /* noop */ }
    const an = this.ctx.createAnalyser();
    an.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    const draw = () => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
      const lvl = Math.min(1, Math.sqrt(sum / buf.length) * 6);
      this.peak = Math.max(this.peak, lvl);
      $('#micLevel').style.width = Math.round(lvl * 100) + '%';
      this.raf = requestAnimationFrame(draw);
    };
    draw();
  },
  stop() {
    cancelAnimationFrame(this.raf);
    try { this.stream && this.stream.getTracks().forEach(t => t.stop()); } catch { /* noop */ }
    try { this.ctx && this.ctx.close(); } catch { /* noop */ }
    this.stream = null; this.ctx = null;
    $('#micLevel').style.width = '0';
  },
};
function micErrFromMedia(e) {
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return 'denied';
  if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) return 'nomic';
  return 'failed';
}
async function stopMicTest(msg) {
  testing = false;
  meter.stop();
  mic.onError = null;
  await mic.stop();
  $('#micTest').textContent = 'Test microphone';
  if (msg) $('#micOut').textContent = msg;
}
$('#micTest').addEventListener('click', async () => {
  const out = $('#micOut');
  if (testing) {
    const t = mic.text();
    return stopMicTest(t ? `Working. Heard: "${t.slice(-90)}"` : 'Stopped.');
  }
  if (!mic.available()) { out.textContent = micErrorMsg('unsupported'); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { out.textContent = micErrorMsg('unsupported'); return; }
  testing = true; $('#micTest').textContent = 'Stop test'; out.textContent = 'Starting the microphone…';
  // 1. Microphone permission, released at once so nothing holds the microphone yet.
  const micErr = await checkMicrophone();
  if (micErr) return stopMicTest(micErrorMsg(micErr));
  // 2. Speech-to-text: proves words come through. It must start before the level meter opens the
  //    microphone again: Safari refuses to start its recognizer while the page is already capturing.
  mic.reset();
  mic.onUpdate = null; mic.onActivity = null;
  mic.onError = e => { if (testing) stopMicTest(micErrorMsg(e.code, e.detail)); };
  try { await mic.start(); }
  catch (e) { return stopMicTest(micErrorMsg(e.code, e.detail)); }
  // 3. Raw audio level, for the green bar. Speech-to-text already works, so a failure here is not fatal.
  try { await meter.start(); } catch { /* the bar stays still; words still come through */ }
  out.textContent = 'Listening… say a sentence. The green bar should move when you talk.';
  const started = Date.now();
  const iv2 = setInterval(() => {
    if (!testing) return clearInterval(iv2);
    const t = mic.text();
    if (t) out.textContent = `Working. Heard: "${t.slice(-90)}"`;
    else if (Date.now() - started > 8000) {
      out.textContent = meter.peak < 0.05
        ? 'The microphone is on but silent. Check that the right microphone is selected and not muted (System Settings → Sound → Input), then test again.'
        : 'Sound is reaching the microphone, but no words have come through yet. Keep talking; if nothing appears, reload the page' + (isSafari ? '. If Safari still shows no words, quit it (⌘Q) and reopen it, or use Chrome.' : '.');
    }
  }, 400);
});

/* ---------------- plan ---------------- */
function buildPlan(n) {
  let comps = settings.focus.slice();
  if (settings.role) for (const [re, list] of ROLE_HINTS) { if (re.test(settings.role)) { comps.push(...list); break; } }
  comps.push(...shuffle(Object.keys(COMPS)));
  comps = [...new Set(comps)].slice(0, n);
  return comps.map(c => ({ comp: c, q: pick(BANK[c]) }));
}

$('#setupForm').addEventListener('submit', async e => {
  e.preventDefault();
  showErr('setupErr', '');
  formToSettings();
  if (settings.role && !/[a-z]/i.test(settings.role)) {
    showErr('setupErr', 'A target role should be a job title, like "Marketing coordinator". Or leave it blank.');
    $('#role').focus();
    return;
  }
  if (testing) await stopMicTest('');
  // Answers are by voice only (I2): no working microphone, no interview (failure cases).
  const mode = 'voice';
  const note = '';
  if (!mic.available()) { showErr('setupErr', micErrorMsg('unsupported')); return; }
  const micProblem = await checkMicrophone();
  if (micProblem) { showErr('setupErr', micErrorMsg(micProblem)); $('#micOut').textContent = micErrorMsg(micProblem); return; }
  const n = (LENGTHS.find(l => l.id === settings.len) || LENGTHS[1]).n;
  const btn = $('#startBtn');
  btn.disabled = true;
  busy(true, 'Getting your interviewer ready…', 'One moment');
  try {
    let plan = null;
    if (cfg.ai && (settings.role || settings.focus.length)) {
      busy(true, 'Getting your interviewer ready…', 'Tailoring questions' + (settings.role ? ' for ' + settings.role : ''));
      try {
        const q = await withTimeout(api.post('/api/ai/questions', { role: settings.role, level: settings.level, focus: settings.focus, n }), 16000);
        if (q && Array.isArray(q.questions) && q.questions.length === n) plan = q.questions;
      } catch (e) { if (e.code === 'notice_required') throw e; /* fall back to the question bank */ }
    }
    if (!plan) plan = buildPlan(n);
    const out = await api.post('/api/interviews', {
      role: settings.role, level: settings.level, length: settings.len,
      style: 'balanced', mode, plan,
    });
    capInfo = out.cap || capInfo;
    busy(false);
    startInterview(out.interview.id, plan, out.plan || plan, mode, note);
  } catch (err) {
    busy(false);
    btn.disabled = false;
    if (err.code === 'notice_required') return showNotice();
    if (err.code === 'daily_cap') { showErr('setupErr', err.message); paintCap(); return; }
    showErr('setupErr', err.message);
  }
});

/* ---------------- interview ---------------- */
function startInterview(id, plan, serverPlan, mode, note) {
  const style = STYLES[0];
  iv = {
    id, plan: serverPlan && serverPlan.length === plan.length ? serverPlan : plan,
    idx: 0, fuCount: 0, turns: [], cur: null, ord: 0, done: false,
    started: Date.now(), style, role: settings.role, level: settings.level, mode,
  };
  $('#ivName').textContent = style.name;
  $('#ivTitle').textContent = style.title + (settings.role ? ' · ' + settings.role : '');
  $('#liveFill').hidden = !settings.coach;
  $('#livePace').hidden = !settings.coach;
  go('interview');
  showErr('ivErr', note || '');
  setAnswerMode();
  askNext(true);
}
function setAnswerMode() {
  $('#micBtn').style.display = '';
  $('#answer').readOnly = true; // I2: the transcript is what you said, never typed
  $('#answer').placeholder = 'Press the mic and start talking. Your words appear here.';
}
function progress() {
  const total = iv.plan.length;
  $('#qCount').textContent = `Question ${Math.min(iv.idx + 1, total)} of ${total}`;
  $('#progBar').style.width = (iv.idx / total * 100) + '%';
}
async function askNext(first) {
  if (iv.idx >= iv.plan.length) return finish('completed');
  iv.fuCount = 0;
  const p = iv.plan[iv.idx];
  const intro = first ? pick(OPENERS) + ' ' : pick(TRANSITIONS) + ' ';
  await ask(p.q, 'main', p.comp, intro);
}
async function ask(q, kind, comp, lead) {
  progress();
  $('#qKind').textContent = kind === 'main' ? (COMPS[comp] || 'Question') : 'Follow-up';
  $('#question').textContent = q;
  iv.cur = { q, kind, comp, qi: iv.idx, answer: '', voice: iv.mode === 'voice', pauses: [], askedAt: Date.now(), ord: iv.turns.length, fuType: kind === 'follow' ? iv._lastFuType : null };
  iv.ord = iv.turns.length;
  $('#answer').readOnly = true;
  showErr('ivErr', '');
  mic.reset();
  $('#answer').value = '';
  $('#hint').textContent = '';
  updateLive();
  $('#doneBtn').disabled = true;
  setStatus('speaking');
  const mine = iv.cur;
  await speak((lead || '') + q);
  if (iv.cur !== mine || iv.done) return;
  setStatus('ready');
  if (settings.autoListen && mic.available()) startListening(true);
}
function setStatus(s) {
  const m = {
    speaking: 'Interviewer is speaking…', ready: 'Press the mic to answer',
    live: 'Listening… press Done answering when you finish',
    paused: 'Microphone paused. Press the mic to continue, or Done answering',
    typing: 'Type your answer', thinking: 'Interviewer is thinking…',
  };
  $('#status').textContent = m[s] || s;
  $('#micBtn').classList.toggle('live', s === 'live');
  $('#micBtn').setAttribute('aria-label', s === 'live' ? 'Pause the microphone' : 'Start answering');
  $('#micBtn').disabled = s === 'thinking';
}

let tick = null, lastAct = 0, inPause = false, pauseStart = 0;
function onActivity() {
  const now = Date.now(), c = iv && iv.cur;
  if (!c) return;
  if (!c.firstWordAt && mic.text()) c.firstWordAt = now;
  if (inPause) { c.pauses.push(now - pauseStart); inPause = false; $('#hint').textContent = ''; }
  lastAct = now;
}
function startTick() {
  clearInterval(tick);
  tick = setInterval(() => {
    const c = iv && iv.cur;
    if (!c) return;
    const now = Date.now();
    if (mic.on && c.firstWordAt && !inPause && now - lastAct > PAUSE_MS) {
      inPause = true; pauseStart = lastAct;
      if (settings.coach) $('#hint').textContent = 'Long pause. It is fine to collect your thoughts, then keep going.';
    }
    $('#tTime').textContent = fmtTime(c.listenAt ? now - c.listenAt : 0);
    // I6: a warning at 2:30 and a hard end at 3:00.
    if (c.listenAt && !c.capFired && now - c.listenAt > 180000) {
      c.capFired = true;
      $('#hint').textContent = 'Three minutes is the limit for one answer. Sending what you have so the next question can be asked.';
      submitAnswer();
    }
    if (settings.coach && c.listenAt && c.firstWordAt) {
      const wc = words(mic.text()).length;
      const min = (now - c.firstWordAt) / 60000;
      if (min > 0.25) $('#tPace').textContent = Math.round(wc / min);
      if (now - c.listenAt > 150000 && !c.capFired) $('#hint').textContent = 'You are past 2:30. Start wrapping up with the result.';
    }
  }, 250);
}
function updateLive() {
  const t = mic.on || mic.text() ? mic.text() : $('#answer').value;
  if (mic.on) $('#answer').value = mic.text();
  $('#tWords').textContent = words(t).length;
  if (settings.coach) $('#tFill').textContent = fillerCounts(t).total;
  $('#doneBtn').disabled = !t.trim() && !mic.on;
}
async function startListening(auto) {
  const c = iv && iv.cur;
  if (!c) return;
  showErr('ivErr', '');
  stopSpeaking();
  mic.finalText = $('#answer').value.trim();
  mic.interim = '';
  mic.onUpdate = updateLive;
  mic.onActivity = onActivity;
  mic.onError = e => { setStatus('paused'); showErr('ivErr', micErrorMsg(e.code, e.detail)); };
  let rec = Promise.resolve(false);
  try {
    const p = mic.start();
    $('#answer').readOnly = true;
    await p;
    // Start the playback recording only once speech-to-text is running: asking for the microphone
    // twice at the same moment can stop Safari's recognizer from starting.
    rec = rack.start(iv.ord);
    if (!c.listenAt) c.listenAt = Date.now();
    lastAct = Date.now();
    inPause = false;
    setStatus('live');
    startTick();
    $('#doneBtn').disabled = false;
  } catch (e) {
    setStatus('ready');
    if (auto && e.code === 'timeout') { showErr('ivErr', 'Press the mic button to start answering.'); return; }
    showErr('ivErr', micErrorMsg(e.code, e.detail));
  } finally { rec.then(ok => { if (!ok) rack.discard(); }); }
}
async function pauseListening() {
  await mic.stop();
  inPause = false;
  $('#answer').value = mic.text();
  setStatus('paused');
  updateLive();
}
$('#micBtn').addEventListener('click', () => { if (!iv || iv.done) return; mic.on ? pauseListening() : startListening(false); });
$('#hideTr').addEventListener('click', () => {
  const a = $('#answer');
  const hidden = a.style.display === 'none';
  a.style.display = hidden ? '' : 'none';
  $('#hideTr').textContent = hidden ? 'Hide transcript' : 'Show transcript';
});
$('#answer').addEventListener('input', () => {
  const c = iv && iv.cur;
  if (c && !c.listenAt) c.listenAt = Date.now();
  if (c && !c.firstWordAt) c.firstWordAt = Date.now();
  updateLive();
});
$('#repeatBtn').addEventListener('click', async () => {
  if (!iv || !iv.cur) return;
  if (mic.on) await pauseListening();
  speak(iv.cur.q);
});
$('#endBtn').addEventListener('click', async () => {
  if (!iv || iv.done) return;
  stopSpeaking();
  const text = mic.on ? (await mic.stop(), mic.text()) : $('#answer').value.trim();
  if (text && iv.cur) {
    const ord = iv.turns.length;
    iv.cur.answer = text;
    iv.cur.endedAt = Date.now();
    iv.turns.push(iv.cur);
    const blob = await rack.stop();
    await saveTurn(iv.turns[iv.turns.length - 1], ord, blob);
  }
  finish('ended_early');
});
$('#doneBtn').addEventListener('click', submitAnswer);
document.addEventListener('keydown', e => {
  if (current !== 'interview' || !iv || iv.done) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (!$('#doneBtn').disabled) submitAnswer();
  } else if (e.code === 'Space' && iv.mode === 'voice' && (document.activeElement === document.body || document.activeElement === $('#micBtn') || $('#answer').readOnly)) {
    e.preventDefault();
    $('#micBtn').click();
  }
});

async function saveTurn(turn, ord, blob) {
  const body = {
    ord, qi: turn.qi, kind: turn.kind, comp: turn.comp, question: turn.q,
    answer: turn.answer || '', skipped: !!turn.skipped,
    timeToStartMs: turn.firstWordAt && turn.listenAt ? Math.max(0, turn.firstWordAt - turn.listenAt) : null,
    answerMs: turn.endedAt && (turn.firstWordAt || turn.listenAt) ? Math.max(0, turn.endedAt - (turn.firstWordAt || turn.listenAt)) : null,
    pauses: turn.pauses || [],
  };
  await api.put(`/api/interviews/${iv.id}/turns`, body);
  if (blob && blob.size) {
    try { await api.rawPut(`/api/interviews/${iv.id}/turns/${ord}/audio`, blob, blob.type || 'audio/webm'); }
    catch { /* the transcript is what matters; a missing recording must not block the turn */ }
  }
}

let submitting = false;
async function submitAnswer() {
  if (submitting || !iv || iv.done) return;
  submitting = true;
  try {
    stopSpeaking();
    if (mic.on) await mic.stop();
    clearInterval(tick);
    const text = (mic.text() || $('#answer').value).trim();
    if (!text) {
      // Failure case: nothing was transcribed. Never move on with an empty answer.
      rack.discard();
      showErr('ivErr', 'Nothing was transcribed. Please repeat your answer: press the mic and speak, then press Done answering.');
      setStatus('ready');
      return;
    }
    showErr('ivErr', '');
    const c = iv.cur;
    const ord = iv.turns.length;
    c.answer = text;
    c.endedAt = Date.now();
    if (!c.listenAt) c.listenAt = c.askedAt;
    iv.turns.push(c);
    $('#answer').readOnly = true;
    setStatus('thinking');
    // Ask for the follow-up now, while the answer and its recording upload, so the AI gets the
    // whole of I4's time budget instead of what is left after the upload.
    const fuP = iv.fuCount < iv.style.maxFU ? getFollowUp().catch(() => null) : Promise.resolve(null);
    const blob = await rack.stop();
    try { await saveTurn(c, ord, blob); }
    catch (e) {
      showErr('ivErr', `${e.message} Your answer is still in the transcript above: press Done again to retry.`);
      iv.turns.pop();
      setStatus('ready');
      return;
    }
    const fu = await fuP;
    if (iv.done) return;
    if (fu) { iv.fuCount++; iv._lastFuType = fu[0]; await ask(fu[1], 'follow', c.comp, ''); }
    else { iv.idx++; askNext(false); }
  } finally { submitting = false; }
}

/* ---------------- follow-ups (I3) ---------------- */
function groupText(qi) { return iv.turns.filter(t => t.qi === qi); }
function ruleFollowUp() {
  const g = groupText(iv.idx);
  const all = g.map(t => t.answer).join(' ');
  const last = g[g.length - 1];
  if (!last) return null;
  const a = analyzeTurn(Object.assign({}, last, { voice: false }));
  const lower = all.toLowerCase();
  const st = {
    R: /\b(as a result|in the end|ended up|the result|outcome|we (shipped|launched|delivered|finished|won|met)|i (shipped|launched|delivered|finished)|increased|decreased|reduced|improved|saved|grew|cut|percent|%)\b/.test(lower),
    A: /\bi (built|created|decided|led|organized|wrote|set up|started|designed|implemented|reorganized|prioritized|suggested|convinced|presented|coordinated|talked|met)\b/.test(lower),
  };
  const quoteMatch = all.match(/\bI ((?:built|created|decided|led|organized|proposed|wrote|set up|started|reached out|designed|implemented|reorganized|prioritized|suggested|changed|convinced|presented|coordinated)\b[^.?!,]{4,55})/i);
  const quote = quoteMatch ? quoteMatch[1].trim() : '';
  const asked = new Set(g.filter(t => t.kind === 'follow').map(t => t.fuType));
  const comp = iv.plan[iv.idx] ? iv.plan[iv.idx].comp : '';
  const cands = [];
  if (a.wc < 35) cands.push(['vague', 'Could you walk me through a specific example? What was the situation, and what exactly did you do?']);
  if (!st.R) cands.push(['result', quote ? `You mentioned you ${quote}. What was the outcome, and how did you know it worked?` : 'How did it turn out? What was the result, and how did you measure it?']);
  if (a.weCount > a.iCount && a.weCount >= 3) cands.push(['own', 'You said "we" a lot there. What was your personal contribution, specifically?']);
  if (!st.A) cands.push(['action', 'What specific steps did you take yourself?']);
  if (st.R && a.nums === 0) cands.push(['num', 'Can you put a number on the impact? Time saved, people affected, anything concrete.']);
  if (['failure', 'feedback', 'conflict'].includes(comp) && !/\b(learn|differently|next time|now i|since then|taught me)\b/i.test(all)) {
    cands.push(['learn', 'Looking back, what would you do differently?']);
  }
  // I3 / acceptance check 4: pick up a specific name or number the candidate said.
  const num = all.match(/\b(\d[\d,.]*\s*(?:%|percent|people|users|students|customers|hours|days|weeks|months|dollars|k\b)?)/i);
  const stop = /^(I|The|We|My|Our|And|But|So|Then|When|After|Before|This|That|They|There|It|In|On|At|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)$/;
  const names = [...all.matchAll(/[^.!?]\s+([A-Z][a-z]{2,}(?:\s[A-Z][a-z]{2,})?)/g)].map(m => m[1]).filter(n => !stop.test(n.split(' ')[0]));
  if (num) cands.splice(1, 0, ['detail', `You mentioned ${num[1].trim()}. How did you arrive at that, and what did it mean for the outcome?`]);
  else if (names.length) cands.splice(1, 0, ['detail', `You mentioned ${names[0]}. What was their part in this, and how did you work with them?`]);
  const c = cands.find(x => !asked.has(x[0]));
  if (c) return c;
  // The first follow-up is required (I3), even when the answer covered the basics.
  if (iv.fuCount < (iv.style.minFU || 0)) return ['reflect', 'What did you learn from that experience, and how have you used it since?'];
  return null;
}

/** Claude's follow-up when the server has AI; the rules engine otherwise, or if Claude is slow or fails. */
async function getFollowUp() {
  if (cfg.ai) {
    const exchange = groupText(iv.idx).map(t => ({ q: t.q, answer: t.answer }));
    try {
      // I4: the interviewer must start speaking within 5 seconds, so a slow AI hands over to the rules.
      const required = iv.fuCount < (iv.style.minFU || 0);
      const out = await withTimeout(api.post(`/api/interviews/${iv.id}/ai/followup`, { exchange, style: iv.style.id, required }), 4000);
      if (out && typeof out.followUp === 'string' && out.followUp) return ['ai', out.followUp];
      if (out && out.followUp === null && !required) return null;
    } catch { /* fall through to rules */ }
  }
  return ruleFollowUp();
}

/** Ask Claude to coach the finished report, then show and store its notes. */
async function aiCoach(rep, id) {
  if (!cfg.ai) return;
  $('#fixSrc').textContent = 'Your AI coach is reviewing your answers… (showing the quick analysis meanwhile)';
  const top = Object.entries(rep.f.c).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => `${x[0]} ${x[1]}`).join(', ');
  const body = {
    answers: rep.groups.map(g => ({ question: g.q, exchange: g.turns.map(t => ({ q: t.q, answer: t.answer })) })),
    measures: { fillers: rep.f.total, fillRate: +rep.fillRate.toFixed(1), topFillers: top, longAnswers: rep.long.length, pauses: rep.pauses.length, voice: rep.voice, wpm: rep.avgWpm },
  };
  try {
    const out = await withTimeout(api.post(`/api/interviews/${id}/ai/coach`, body), 55000);
    if (viewing !== id) return; // the user moved on to another report
    rep.summary = out.summary;
    out.perAnswer.forEach((p, i) => { if (rep.groups[i]) rep.groups[i].ai = p; });
    rep.fixes = out.top3.map(f => Object.assign(f, { where: f.answer && rep.groups[f.answer - 1] ? `Q${rep.groups[f.answer - 1].qi + 1}` : (f.where || '') }));
    rep.aiFixes = true;
    renderReport(rep);
    try { await api.put(`/api/interviews/${id}/report`, { payload: rep }); } catch { /* shown already; next open re-renders the rules version */ }
  } catch {
    if (viewing === id) $('#fixSrc').textContent = 'Ranked by how much each one would raise your score. (The AI coach did not respond in time, so this is the built-in analysis.)';
  }
}

/* ---------------- finishing ---------------- */
function stopAll() {
  stopSpeaking();
  clearInterval(tick);
  try { if (mic.on) mic.stop(); } catch { /* noop */ }
  rack.discard();
}
async function finish(status) {
  if (!iv || iv.done) return;
  iv.done = true;
  stopAll();
  const answered = iv.turns.filter(t => t.answer && t.answer.trim());
  const id = iv.id;
  if (!answered.length) {
    // Nothing was captured: no report, and the slot goes back.
    try { await api.patch(`/api/interviews/${id}`, { status: 'failed' }); } catch { /* ignore */ }
    try { await api.del(`/api/interviews/${id}`); } catch { /* already gone */ }
    await refreshCap();
    go('setup');
    showErr('setupErr', 'You ended the interview before answering anything, so there is no report and the interview was not used up.');
    return;
  }
  busy(true, 'Reading your answers…', 'Building the report');
  let rep;
  try {
    await api.patch(`/api/interviews/${id}`, { status });
    rep = buildReport({
      turns: answered, plan: iv.plan, role: iv.role, level: iv.level,
      style: iv.style, mode: iv.mode, started: iv.started,
    });
    rep.sid = id;
    viewing = id;
    await api.put(`/api/interviews/${id}/report`, { payload: rep });
  } catch (e) {
    busy(false);
    go('history');
    showErr('histErr', `The interview is saved, but the report could not be stored: ${e.message} Open the interview to try again.`);
    return;
  }
  busy(false);
  renderReport(rep);
  go('report');
  aiCoach(rep, id);
  await refreshCap();
}

/* ---------------- report ---------------- */
const lvl = (v, good, ok) => v <= good ? ['good', 'Good'] : v <= ok ? ['ok', 'Could improve'] : ['bad', 'Needs work'];
let viewingData = null;

function renderReport(r, data) {
  const arc = 2 * Math.PI * 52;
  $('#ringArc').setAttribute('stroke-dasharray', `${arc * r.overall / 100} ${arc}`);
  $('#rScore').textContent = r.overall;
  $('#rTitle').textContent = r.overall >= 80 ? 'Strong interview' : r.overall >= 60 ? 'Solid, with clear things to sharpen' : 'Good practice. Here is what to work on';
  const totalQ = (data && data.interview.questions) || r.totalQ || r.groups.length;
  $('#rSub').textContent = `${r.groups.length} of ${totalQ} questions answered · ${fmtTime(r.durMs || 0)} · ${r.role ? r.role + ' · ' : ''}${(STYLES.find(s => s.id === r.style) || {}).b || ''} interviewer`;
  $('#rSummary').textContent = r.summary || '';
  const fl = lvl(r.fillRate, 3, 6);
  const pl = r.voice ? lvl(r.pauses.length, 2, 5) : ['ok', 'Not measured (typed)'];
  const rl = lvl(r.long.length, 0, 1);
  const ql = r.qual >= 4 ? ['good', 'Good'] : r.qual >= 3 ? ['ok', 'Could improve'] : ['bad', 'Needs work'];
  $('#tiles').innerHTML = [
    ['Answer quality', r.qual.toFixed(1) + '/5', 'Structure, specifics, ownership', ql],
    ['Filler words', r.fillRate.toFixed(1), `per 100 words (${r.f.total} total)`, fl],
    ['Rambling', String(r.long.length), `long answer${r.long.length === 1 ? '' : 's'} · ${r.wc} words total`, rl],
    ['Long pauses', r.voice ? String(r.pauses.length) : '–', r.voice ? (r.avgWpm ? `Pace ${r.avgWpm} wpm` : '3+ second silences') + (r.avgLat != null ? ` · starts in ${(r.avgLat / 1000).toFixed(1)}s` : '') : 'Voice only', pl],
  ].map(t => `<div class="tile"><small>${esc(t[0])}</small><b>${esc(t[1])}</b><small>${esc(t[2])}</small><div class="lv ${t[3][0]}">${esc(t[3][1])}</div></div>`).join('');

  const fixes = r.fixes || [];
  $('#fixSrc').textContent = r.aiFixes ? 'Written by the AI coach from your transcript and the measurements.' : 'Ranked by how much each one would raise your score.';
  $('#fixes').innerHTML = fixes.map((f, i) => `<div class="fix"><span class="n">${i + 1}</span><h3>${esc(f.title)}</h3><p>${esc(f.why)}</p><p><b>Try this:</b> ${esc(f.how)}</p>${f.ex ? `<q>${esc(f.ex)}</q>` : ''}${f.where ? `<p class="small mute" style="margin:8px 0 0">See ${esc(f.where)}</p>` : ''}</div>`).join('');

  $('#qBars').innerHTML = r.groups.map((g, i) => `<div><span>Q${g.qi + 1} ${esc(COMPS[g.comp] || '')}</span><i style="width:${g.sc.score5 / 5 * 100}%"></i><b>${g.sc.score5}</b></div>`).join('');
  const fe = Object.entries(r.f.c).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const fmax = fe.length ? fe[0][1] : 1;
  $('#fBars').innerHTML = fe.length
    ? fe.map(([k, v]) => `<div><span>"${esc(k)}"</span><i style="width:${v / fmax * 100}%;background:var(--acc)"></i><b>${v}</b></div>`).join('')
    : '<p class="mute">No filler words detected. Nice.</p>';

  const audioOrd = new Map();
  if (data && data.turns) data.turns.forEach(t => { if (t.hasAudio) audioOrd.set(`${t.qi}:${t.kind}:${t.answer.slice(0, 40)}`, t.ord); });

  $('#qaList').innerHTML = r.groups.map(g => {
    const sc = g.sc;
    const main = g.turns[0];
    const m = main.a;
    const tags = [['S', 'Situation'], ['T', 'Task'], ['A', 'Action'], ['R', 'Result']]
      .map(([k, n]) => `<span class="${sc.st[k] ? 'y' : ''}">${sc.st[k] ? '✓' : '✗'} ${n}</span>`).join('');
    const meta = [
      `${sc.wc} words`,
      m && m.durMs && main.voice ? fmtTime(m.durMs) : '',
      m && m.wpm ? m.wpm + ' wpm' : '',
      `${g.turns.reduce((a, t) => a + t.a.fill.total, 0)} fillers`,
      m && m.latency != null ? `started after ${(m.latency / 1000).toFixed(1)}s` : '',
    ].filter(Boolean).join(' · ');
    const body = g.turns.map(t => {
      const pauses = (t.pauses || []).filter(p => p >= PAUSE_MS);
      const pauseStr = pauses.length ? ` <span class="mute small">⏸ ${pauses.map(p => (p / 1000).toFixed(1) + 's').join(', ')}</span>` : '';
      const ord = audioOrd.get(`${t.qi}:${t.kind}:${(t.answer || '').slice(0, 40)}`);
      const audio = ord != null
        ? `<audio controls preload="none" src="/api/interviews/${encodeURIComponent(viewing)}/turns/${ord}/audio" style="width:100%;max-width:420px;margin:6px 0 10px"></audio>`
        : '<p class="small mute" style="margin:0 0 8px">No recording of this answer.</p>';
      const text = `<div class="tr">${highlight(t.answer)}${pauseStr}</div>${measureRow(t.m || measuresOf(t, g.turns.map(x => x.answer).join(' ')))}`;
      return t.kind === 'main'
        ? `${audio}${text}`
        : `<p class="small" style="margin:12px 0 6px"><b>Follow-up:</b> ${esc(t.q)}</p>${audio}${text}`;
    }).join('');
    const note = `<p class="anote">${esc(g.note || answerNote(g))}</p>`;
    const coach = g.ai && g.ai.feedback ? `<div class="coachnote"><b>Coach:</b> ${esc(g.ai.feedback)}${g.ai.stronger ? `<br><b>Stronger opening:</b> <i>“${esc(g.ai.stronger)}”</i>` : ''}</div>` : '';
    return `<div class="qa"><h3>Q${g.qi + 1}. ${esc(g.q)}</h3>
      <div class="star">${tags}<span>Score ${g.ai && g.ai.score ? g.ai.score : sc.score5}/5</span></div>
      <p class="small mute" style="margin:0 0 8px">${esc(meta)}</p>${note}${coach}${body}</div>`;
  }).join('');

  $('#rateStars').style.display = '';
  window._lastReport = r;
}

/** F3: the four measures for one answer, with flags. */
function measureRow(m) {
  const sec = ms => ms == null ? '–' : ms >= 60000 ? fmtTime(ms) : `${Math.round(ms / 1000)}s`;
  const cell = (label, value, flag, hint) => `<span class="ms${flag ? ' flag' : ''}"><small>${esc(label)}</small><b>${esc(value)}</b>${flag ? `<em>${esc(hint)}</em>` : ''}</span>`;
  return `<div class="measures">
    ${cell('Filler words', `${m.fillers}${m.fillersPerMin != null ? ` · ${m.fillersPerMin}/min` : ''}`, m.fillerFlag, 'Over 5 per minute')}
    ${cell('Answer length', sec(m.lengthMs), m.lengthFlag, m.lengthMs != null && m.lengthMs < 30000 ? 'Under 30 seconds' : 'Over 2 minutes')}
    ${cell('Rambling', m.rambling ? m.rambling.why : 'No', !!m.rambling, m.rambling ? m.rambling.quote : '')}
    ${cell('Time to start', sec(m.startMs), m.startFlag, 'Over 10 seconds')}
  </div>`;
}

/* rating (F5) */
let pendingRate = 0;
function drawStars() {
  $$('#rateStars button').forEach((b, i) => {
    b.classList.toggle('on', i < pendingRate);
    b.setAttribute('aria-pressed', String(i < pendingRate));
  });
}
function paintRating(rating) {
  pendingRate = rating ? rating.score : 0;
  $('#rateComment').value = rating ? (rating.comment || '') : '';
  drawStars();
  $('#rateMsg').textContent = rating
    ? `Saved ${when(rating.createdAt)}. You can change it.`
    : 'Your rating is saved with this interview so improvements can be judged later.';
}
$('#rateStars').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  pendingRate = Number(b.dataset.v);
  drawStars();
  $('#rateMsg').textContent = 'Now press Save rating.';
});
$('#rateSave').addEventListener('click', async () => {
  if (!pendingRate) { $('#rateMsg').textContent = 'Pick a score from 1 to 5 first.'; return; }
  if (!viewing) { $('#rateMsg').textContent = 'This report is not saved, so the rating cannot be kept.'; return; }
  try {
    const out = await api.put(`/api/interviews/${viewing}/rating`, { score: pendingRate, comment: $('#rateComment').value.trim() });
    paintRating(out.rating);
  } catch (e) { $('#rateMsg').textContent = e.message; }
});

/* open one saved interview in full (H2) */
async function openSession(id) {
  showErr('histErr', '');
  busy(true, 'Opening the interview…', '');
  let d;
  try { d = await api.get(`/api/interviews/${id}`); }
  catch (e) { busy(false); go('history'); showErr('histErr', e.message); return; }
  viewing = id;
  viewingData = d;
  let payload = d.report && d.report.payload;
  if (!payload) {
    // The interview was closed before a report existed: build one from the stored turns.
    const turns = (d.turns || []).filter(t => t.answer).map(t => ({
      q: t.question, kind: t.kind, comp: t.comp, qi: t.qi, answer: t.answer, voice: true,
      listenAt: 0, firstWordAt: t.timeToStartMs || 0, endedAt: (t.timeToStartMs || 0) + (t.answerMs || 0),
      timeToStartMs: t.timeToStartMs, answerMs: t.answerMs,
      pauses: t.pauses || [],
    }));
    if (!turns.length) {
      busy(false);
      go('history');
      showErr('histErr', 'That interview was closed before any answer was saved, so there is nothing to report.');
      return;
    }
    payload = buildReport({
      turns, plan: d.plan, role: d.interview.role, level: d.interview.level,
      style: STYLES.find(s => s.id === d.interview.style) || STYLES[0],
      mode: d.interview.mode, started: Date.now(),
    });
    payload.sid = id;
    try { await api.put(`/api/interviews/${id}/report`, { payload }); } catch { /* keep the local copy */ }
  }
  busy(false);
  renderReport(payload, d);
  paintRating(d.rating);
  go('report');
}

$('#againBtn').addEventListener('click', () => go('setup'));
$('#sameBtn').addEventListener('click', () => go('setup'));
$('#copyBtn').addEventListener('click', async () => {
  const r = window._lastReport;
  if (!r) return;
  const lines = [
    `Interview report – ${new Date().toLocaleString()}`,
    `Overall ${r.overall}/100 · Answer quality ${r.qual.toFixed(1)}/5 · Fillers ${r.fillRate.toFixed(1)}/100 words · Long answers ${r.long.length}`,
    '', 'TOP 3 THINGS TO FIX',
  ];
  (r.fixes || []).forEach((f, i) => lines.push(`${i + 1}. ${f.title}${f.where ? ` (${f.where})` : ''} – ${f.why} Try this: ${f.how}`));
  lines.push('', 'ANSWERS');
  r.groups.forEach(g => {
    lines.push(`Q${g.qi + 1}. ${g.q} (score ${g.sc.score5}/5)`);
    g.turns.forEach(t => lines.push((t.kind === 'main' ? '' : `Follow-up: ${t.q}\n`) + 'A: ' + t.answer));
    lines.push('');
  });
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    $('#copyMsg').textContent = 'Copied. Paste it into a doc to keep it.';
  } catch { $('#copyMsg').textContent = 'Your browser blocked copying. Select the text and copy it by hand.'; }
});

/* ---------------- history (H1, H3) ---------------- */
function statusLabel(s) {
  return s === 'completed' ? 'Completed' : s === 'ended_early' ? 'Ended early'
    : s === 'failed' ? 'Failed' : 'In progress';
}
function histRows(items, { staff = false } = {}) {
  if (!items.length) return '<p class="mute">No interviews yet. Your first one will show up here.</p>';
  return '<div class="histlist">' + items.map(r => `
    <div class="histrow">
      <button class="histmain" type="button" data-open="${esc(r.id)}">
        <span class="hwhen">${esc(when(r.startedAt))}</span>
        <span class="hwhat"><b>${esc(r.role || 'General behavioural')}</b>
          <span class="mute small">${r.questions} questions · ${r.answered} answered${staff && r.owner ? ' · ' + esc(r.owner) : ''}</span></span>
        <span class="hstat">
          <span class="tag ${esc(r.status)}">${esc(statusLabel(r.status))}</span>
          ${r.deleted ? '<span class="tag failed">Deleted</span>' : ''}
          ${r.overall != null ? `<b>${r.overall}</b><span class="mute small">/100</span>` : ''}
          ${r.rating ? `<span class="mute small">rated ${r.rating}/5</span>` : ''}
        </span>
        <span class="hopen">Open →</span>
      </button>
      ${staff ? '' : `<button class="btn tiny" type="button" data-del="${esc(r.id)}" aria-label="Delete this interview">Delete</button>`}
    </div>`).join('') + '</div>';
}
async function loadHistory() {
  const box = $('#histList');
  box.innerHTML = '<p class="mute">Loading your interviews…</p>';
  try {
    const out = await api.get('/api/interviews');
    capInfo = out.cap || capInfo;
    box.innerHTML = histRows(out.items);
  } catch (e) {
    box.innerHTML = '';
    showErr('histErr', e.message);
  }
}
async function loadHome() {
  const box = $('#homeHist');
  try {
    const out = await api.get('/api/interviews');
    capInfo = out.cap || capInfo;
    box.innerHTML = out.items.length
      ? `<h2>Your recent interviews</h2>${histRows(out.items.slice(0, 3))}<p style="margin:16px 0 40px"><button class="btn" data-go="history">See all ${out.items.length}</button></p>`
      : '';
  } catch { box.innerHTML = ''; }
  paintCap();
}

/* open / delete from any list */
const delArmed = new Set();
document.addEventListener('click', e => {
  const d = e.target.closest('[data-del]');
  if (d) {
    e.preventDefault();
    e.stopPropagation();
    const id = d.dataset.del;
    if (!delArmed.has(id)) {
      delArmed.add(id);
      d.textContent = 'Confirm delete';
      d.title = 'Removes it from your History. The team keeps its copy, as the recording notice said.';
      showErr(current === 'history' ? 'histErr' : 'homeErr', 'Press Confirm delete to remove it from your History. The team and instructor keep their copy (see the recording notice).');
      setTimeout(() => {
        if (delArmed.delete(id)) {
          const still = document.querySelector(`[data-del="${id}"]`);
          if (still) still.textContent = 'Delete';
        }
      }, 5000);
      return;
    }
    delArmed.delete(id);
    api.del(`/api/interviews/${id}`)
      .then(() => { showErr('histErr', ''); if (current === 'history') loadHistory(); else loadHome(); })
      .catch(err => showErr('histErr', err.message));
    return;
  }
  const o = e.target.closest('[data-open]');
  if (o) { e.preventDefault(); openSession(o.dataset.open); }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = document.activeElement;
  const o = el && el.closest ? el.closest('[data-open]') : null;
  if (o) { e.preventDefault(); openSession(o.dataset.open); }
});

/* ---------------- team view (T1, T2, T3) ---------------- */
async function loadTeam() {
  if (!account || !account.isStaff) return;
  const filter = $('#teamFilter').value;
  const q = $('#teamQ').value.trim();
  showErr('teamErr', '');
  $('#teamList').innerHTML = '<p class="mute">Loading every interview…</p>';
  try {
    const stats = await api.get('/api/team/stats');
    $('#teamStats').innerHTML = [
      ['Interviews started', stats.interviewsStarted, `${stats.accounts} accounts`],
      ['Completed', stats.interviewsCompleted, `${stats.interviewsEndedEarly} ended early`],
      ['Failed', stats.interviewsFailed, `${stats.interviewsDeleted} deleted by users`],
      ['Average rating', stats.averageRating == null ? '–' : stats.averageRating.toFixed(2), `from ${stats.ratedInterviews} rating${stats.ratedInterviews === 1 ? '' : 's'}`],
      ['AI cost / interview', stats.averageAiCostPerInterview == null ? '–' : '$' + stats.averageAiCostPerInterview.toFixed(4), `$${stats.totalAiCost.toFixed(2)} in total`],
    ].map(t => `<div class="tile"><small>${esc(t[0])}</small><b>${esc(String(t[1]))}</b><small>${esc(t[2])}</small></div>`).join('');

    const params = new URLSearchParams();
    if (filter === 'deleted') params.set('deleted', 'only');
    else if (filter) params.set('status', filter);
    if (q) params.set('q', q);
    const out = await api.get('/api/team/interviews' + (params.toString() ? '?' + params : ''));
    $('#teamList').innerHTML = out.items.length ? histRows(out.items, { staff: true }) : '<p class="mute">No interviews match that filter.</p>';
  } catch (e) {
    $('#teamList').innerHTML = '';
    showErr('teamErr', e.message);
  }
}
$('#teamFilter').addEventListener('change', loadTeam);
let teamTimer = null;
$('#teamQ').addEventListener('input', () => { clearTimeout(teamTimer); teamTimer = setTimeout(loadTeam, 350); });

/* ---------------- boot ---------------- */
async function boot() {
  try { cfg = await api.get('/api/config'); } catch { /* defaults are enough to start */ }
  try {
    const me = await api.get('/api/me');
    account = me.account;
  } catch { account = null; }
  paintAccount();
  if (!account) return showSignin();
  if (!account.noticeAccepted) return showNotice();
  go('home');
}
boot();
