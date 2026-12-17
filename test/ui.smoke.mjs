/* End-to-end smoke test in a real browser.
 * Run with the server up:  node test/ui.smoke.mjs [baseUrl]
 * Signs in, runs a typed interview to the report, rates it, reopens it from History,
 * deletes it, and checks the team view as a staff account. Any console error,
 * page error or failed request fails the run. */

import fs from 'node:fs';
import { chromium } from 'playwright';

// Playwright's bundled browser needs system libraries this machine does not have;
// a real Chrome installed here works and is a more honest test anyway.
const chromePath = process.env.CHROME_PATH
  || ['/etc/profiles/per-user/shaul/bin/google-chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });

const base = process.argv[2] || 'http://127.0.0.1:3111';
const stamp = Date.now().toString(36);
const studentEmail = `smoke.student.${stamp}@example.com`;
const phoneEmail = `smoke.phone.${stamp}@example.com`;
const problems = [];
const steps = [];

function step(name, ok, detail = '') {
  steps.push({ name, ok, detail });
  if (!ok) problems.push(`${name}${detail ? ' — ' + detail : ''}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

// A stand-in for the browser's speech recognition, driven by the test: window.__say(text).
const FAKE_SPEECH = () => {
  class FakeSR {
    start() { window.__sr = this; setTimeout(() => this.onstart && this.onstart(), 30); }
    stop() { setTimeout(() => this.onend && this.onend(), 20); }
    abort() { this.stop(); }
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = FakeSR;
  window.__say = text => {
    const r = window.__sr; if (!r || !r.onresult) return false;
    const res = [{ transcript: text, confidence: 0.9 }]; res.isFinal = true;
    r.onresult({ resultIndex: 0, results: [res] });
    return true;
  };
};

// Fake microphone hardware, permission granted without a prompt.
const browser = await chromium.launch({
  ...(chromePath ? { executablePath: chromePath } : {}),
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});

async function newPage(label) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone'] });
  await ctx.addInitScript(FAKE_SPEECH);
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') problems.push(`[${label}] console: ${m.text()}`); });
  page.on('pageerror', e => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on('requestfailed', r => {
    const u = r.url();
    if (u.includes('accounts.google.com') || u.includes('fonts.googleapis')) return;  // optional extras
    problems.push(`[${label}] request failed: ${u} (${r.failure()?.errorText})`);
  });
  return { ctx, page };
}

async function signIn(page, email) {
  await page.waitForSelector('#v-signin.on', { timeout: 10000 });
  await page.fill('#devEmail', email);
  await page.fill('#devPass', 'correct horse battery');
  await page.click('#devBtn');
}

/* ---------- student: full journey ---------- */
const { ctx: studentCtx, page: student } = await newPage('student');
await student.goto(base, { waitUntil: 'domcontentloaded' });
await student.waitForSelector('#v-signin.on', { timeout: 15000 });
step('signed out shows the sign-in page', true);
step('landing content is hidden while signed out', !(await student.isVisible('#v-home.on')), 'v-home must not be visible');

await signIn(student, studentEmail);
await student.waitForSelector('#v-notice.on', { timeout: 10000 });
step('a new account must accept the notice', true);
step('continue is disabled until the box is ticked', await student.isDisabled('#noticeBtn'));
await student.check('#noticeOk');
await student.click('#noticeBtn');
await student.waitForSelector('#v-setup.on', { timeout: 10000 });
step('accepting the notice reaches setup', true);

await student.click('nav.tabs button[data-go=setup]');
await student.waitForSelector('#v-setup.on');
step('setup shows how many interviews are left today', /interview/i.test(await student.textContent('#capNote')));
step('there is no typed-answer option (I2)', (await student.$$('input[name=mode]')).length === 0);
step('there is no Skip button', (await student.$$('#skipBtn')).length === 0);
await student.click('#micTest');
let peak = 0;
for (let i = 0; i < 20; i++) {
  await student.waitForTimeout(100);
  peak = Math.max(peak, parseFloat(await student.evaluate(() => document.querySelector('#micLevel').style.width) || '0'));
}
step('mic check: the level bar moves with sound (S4)', peak > 0, `peak ${peak}%`);
await student.evaluate(() => window.__say('testing one two three'));
await student.waitForTimeout(500);
const micOut = await student.textContent('#micOut');
step('mic check: spoken words appear', /Working\. Heard: "testing one two three"/.test(micOut), micOut);
await student.click('#micTest');
await student.waitForTimeout(600);
step('mic check stops cleanly', (await student.textContent('#micTest')) === 'Test microphone');
await student.check('input[name=len][value=short]');
await student.uncheck('#speakQ');
await student.fill('#role', 'Software intern');
await student.click('#startBtn');
await student.waitForSelector('#v-interview.on', { timeout: 15000 });
step('an interview starts', true);

const answers = [
  'At my campus job last spring I built the shift schedule in a spreadsheet, and the manager said mistakes dropped by about 30 percent.',
  'I noticed two coworkers were arguing about shifts, so I asked each one what they needed and rewrote the rules, which ended the argument.',
  'We had a deadline I could not meet alone, so I asked a friend to take half the data entry and we finished a day early.',
];
let sawFollowUp = false;
let said = 0;
const t0 = Date.now();
while (Date.now() - t0 < 120000) {
  if (await student.isVisible('#v-report.on')) break;
  const listening = await student.evaluate(() => /Listening/.test(document.querySelector('#status').textContent));
  if (!listening) { await student.waitForTimeout(250); continue; }
  if (/follow/i.test(await student.textContent('#qKind'))) sawFollowUp = true;
  if (said === 0) {
    step('the transcript cannot be typed into', await student.evaluate(() => document.querySelector('#answer').readOnly));
    await student.click('#doneBtn');
    await student.waitForTimeout(400);
    step('an empty answer asks the user to repeat it', /repeat your answer/i.test(await student.textContent('#ivErr')));
    await student.click('#micBtn');
    await student.waitForTimeout(300);
  }
  await student.evaluate(t => window.__say(t), answers[said++ % answers.length]);
  await student.waitForTimeout(150);
  await student.click('#doneBtn');
  await student.waitForTimeout(400);
}
step('the interview reaches a report', await student.isVisible('#v-report.on'), `after ${said} answers`);
step('the interviewer followed up on an answer', sawFollowUp, 'rules engine picks a gap in the answer');

const fixes = await student.$$('#fixes .fix');
step('exactly three fixes are shown', fixes.length === 3, `got ${fixes.length}`);
const answersShown = await student.$$('#qaList .qa');
step('every answer gets its own note', answersShown.length >= 1, `got ${answersShown.length}`);
step('the overall score is filled in', /\d/.test(await student.textContent('#rScore')));
const qa = await student.textContent('#qaList');
step('each answer shows the four measures', ['Filler words', 'Answer length', 'Rambling', 'Time to start'].every(x => qa.includes(x)));
step('each answer note quotes the transcript', (await student.$$eval('#qaList .anote', els => els.every(e => e.textContent.includes('You said: “')))));
step('each fix points to an answer', (await student.$$eval('#fixes .fix', els => els.every(e => /See Q\d/.test(e.textContent)))));

await student.click('#rateStars button[data-v="4"]');
await student.fill('#rateComment', 'The filler count was the useful part.');
await student.click('#rateSave');
await student.waitForTimeout(400);
step('the report can be rated', /saved/i.test(await student.textContent('#rateMsg')), await student.textContent('#rateMsg'));

await student.click('nav.tabs button[data-go=history]');
await student.waitForSelector('#v-history.on');
await student.waitForSelector('#histList .histrow', { timeout: 10000 });
const rowText = await student.textContent('#histList .histrow');
step('history lists the interview with its status', /completed/i.test(rowText), rowText.replace(/\s+/g, ' ').trim().slice(0, 90));
step('history shows the rating', /rated 4\/5/i.test(rowText));

await student.click('#histList [data-open]');
await student.waitForSelector('#v-report.on', { timeout: 10000 });
await student.waitForTimeout(500);
step('a saved interview reopens in full', /\d/.test(await student.textContent('#rScore')));
step('the reopening report still has its three fixes', (await student.$$('#fixes .fix')).length === 3);
step('the saved rating comes back', /saved/i.test(await student.textContent('#rateMsg')));

await student.click('nav.tabs button[data-go=history]');
await student.waitForSelector('#histList .histrow');
await student.click('#histList [data-del]');
step('delete asks for a second click', /confirm/i.test(await student.textContent('#histList [data-del]')));
await student.click('#histList [data-del]');
await student.waitForTimeout(600);
step('the interview leaves the history', (await student.$$('#histList .histrow')).length === 0);

/* the daily cap: three interviews, the fourth is refused */
await student.click('nav.tabs button[data-go=setup]');
for (let i = 0; i < 4; i++) {
  await student.waitForTimeout(400);
  if (await student.isDisabled('#startBtn')) break; // the deleted interview still counts (H3)
  await student.check('input[name=len][value=short]');
  await student.click('#startBtn');
  const gotInterview = await student.waitForSelector('#v-interview.on', { timeout: 8000 }).then(() => true).catch(() => false);
  if (!gotInterview) break;
  for (let w = 0; w < 32 && !(await student.evaluate(() => /Listening/.test(document.querySelector('#status').textContent))); w++) await student.waitForTimeout(250);
  await student.evaluate(() => window.__say('At my job I fixed the schedule and as a result errors dropped.'));
  await student.click('#endBtn');
  await student.waitForSelector('#v-report.on', { timeout: 8000 }).catch(() => {});
  await student.waitForSelector('#v-setup.on', { timeout: 8000 }).catch(() => {});
  await student.waitForTimeout(300);
  await student.click('nav.tabs button[data-go=setup]');
  await student.waitForSelector('#v-setup.on');
}
await student.click('nav.tabs button[data-go=setup]');
await student.waitForSelector('#v-setup.on');
await student.waitForTimeout(500);
const capTxt = await student.textContent('#capNote');
step('at the cap, Start is disabled and shows the reset time', (await student.isDisabled('#startBtn')) && /unlocks/i.test(capTxt), capTxt.trim());

/* ---------- a blocked microphone stops the interview from starting ---------- */
{
  const { page: blocked } = await newPage('blocked');
  await blocked.context().clearPermissions();
  await blocked.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
  });
  await blocked.goto(base, { waitUntil: 'domcontentloaded' });
  await signIn(blocked, `smoke.blocked.${stamp}@example.com`);
  await blocked.waitForSelector('#v-notice.on', { timeout: 10000 });
  await blocked.check('#noticeOk');
  await blocked.click('#noticeBtn');
  await blocked.waitForSelector('#v-setup.on', { timeout: 10000 });
  await blocked.click('#startBtn');
  await blocked.waitForTimeout(800);
  step('a blocked mic shows how to enable it', /address bar/i.test(await blocked.textContent('#setupErr')));
  step('a blocked mic keeps the interview from starting', !(await blocked.isVisible('#v-interview.on')));
}

/* ---------- team account ---------- */
const { ctx: teamCtx, page: team } = await newPage('team');
await team.goto(base, { waitUntil: 'domcontentloaded' });
await signIn(team, 'team@example.com');
await team.waitForSelector('#v-notice.on', { timeout: 10000 }).catch(() => {});
if (await team.isVisible('#noticeOk')) { await team.check('#noticeOk'); await team.click('#noticeBtn'); }
await team.waitForSelector('#v-setup.on, #v-home.on', { timeout: 10000 });
step('a team account sees the Team tab', await team.isVisible('#navTeam'));
await team.click('#navTeam');
await team.waitForSelector('#v-team.on');
await team.waitForSelector('#teamStats .tile', { timeout: 10000 });
const stats = await team.$$('#teamStats .tile');
step('team view shows its summary tiles', stats.length >= 4, `got ${stats.length}`);
await team.waitForSelector('#teamList .histrow', { timeout: 10000 });
step('team view lists other people interviews', (await team.textContent('#teamList')).includes(studentEmail));
const exportHref = await team.getAttribute('#teamExport', 'href');
step('the export link points at the export', exportHref === '/api/team/export', exportHref);

/* ---------- phone ---------- */
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const phone = await phoneCtx.newPage();
phone.on('pageerror', e => problems.push(`[phone] pageerror: ${e.message}`));
await phone.goto(base, { waitUntil: 'domcontentloaded' });
await phone.waitForSelector('#v-signin.on', { timeout: 15000 });
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
step('the sign-in page does not scroll sideways on a phone', overflow <= 1, `overflow ${overflow}px`);
await phone.fill('#devEmail', phoneEmail);
await phone.fill('#devPass', 'correct horse battery');
await phone.click('#devBtn');
await phone.waitForSelector('#v-notice.on', { timeout: 10000 });
await phone.check('#noticeOk');
await phone.click('#noticeBtn');
await phone.waitForSelector('#v-setup.on', { timeout: 10000 });
await phone.click('nav.tabs button[data-go=home]');
await phone.waitForSelector('#v-home.on', { timeout: 10000 });
const overflow2 = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
step('the home page does not scroll sideways on a phone', overflow2 <= 1, `overflow ${overflow2}px`);
await phone.click('nav.tabs button[data-go=setup]');
await phone.waitForSelector('#v-setup.on');
const overflow3 = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
step('the setup page does not scroll sideways on a phone', overflow3 <= 1, `overflow ${overflow3}px`);

await browser.close();

const failed = steps.filter(s => !s.ok).length;
console.log(`\n${steps.length - failed}/${steps.length} checks passed`);
if (problems.length) {
  console.log('\nProblems:');
  for (const p of [...new Set(problems)]) console.log(' - ' + p);
}
process.exit(problems.length ? 1 : 0);
