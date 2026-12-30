#!/usr/bin/env node
/**
 * RESIL-MOCK page checks — the student-visible failure states in a real browser, against a LOCAL fixture build only:
 *   EXAM_UX_FIXTURE=1 npx next build && EXAM_UX_FIXTURE=1 npx next start -p 3107
 *   (synthetic attempt, fake ids, no sign-in, no database: every /api/assessment/* call is answered by this script)
 *   S-1 R2 signed out mid-test: a save answered 401 shows "Sign in again" (back to the SAME test), the chip says
 *       signed out (never "Time is over"), the answer stays in the device queue, nothing more is sent while paused
 *   S-2 R2 signed in again: a good state check resumes the autosave; the paused answer is sent; notice + queue clear
 *   S-3 R1 two quick taps on one question while the first save is slow: never two saves on the wire; the server's last
 *       write is the newest tap
 *   S-4 R6 the exam error screen: no "Go Home"; "Resume test" reloads the page
 *   S-5 R7 the result notice names exactly the answers the server did not receive (D3), then clears the device copies
 *   S-6 R5 the countdown re-syncs to the server's time left (the page thought 60 min, the server says 30)
 *   S-7 isolation: no request leaves this machine
 * Usage: node scripts/live/test_resil_mock_pages.cjs http://localhost:3107
 */
const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3107').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
const ATTEMPT = 'fx000000-0000-4000-8000-000000000000';

let fails = 0;
let passes = 0;
const check = (name, ok, info) => {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`);
};
const isLocal = (u) => {
  try {
    const h = new URL(u).hostname;
    return ['localhost', '127.0.0.1', '[::1]'].includes(h) || u.startsWith('data:') || u.startsWith('blob:');
  } catch {
    return true;
  }
};
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const secondsOf = (label) => {
  const parts = String(label || '').replace(/^[^\d]*/, '').split(':').map(Number);
  return parts.reduce((a, n) => a * 60 + n, 0);
};

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let external = 0;

  /** the player with a per-test fake of /api/assessment/* (handler(name, request) → { status, body }) */
  async function player(handler, query = '') {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    page.on('request', (r) => {
      if (!isLocal(r.url())) external++;
    });
    await page.route('**/api/assessment/**', async (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      const r = await handler(name, route.request());
      return route.fulfill(json(r.status, r.body));
    });
    const resp = await page.goto(`${BASE}/dev/exam-fixture${query}`, { waitUntil: 'load', timeout: 120000 });
    if (!resp || resp.status() !== 200) throw new Error(`fixture answered ${resp && resp.status()} — build and start with EXAM_UX_FIXTURE=1`);
    await page.getByRole('button', { name: /Begin Test/ }).click();
    await page.locator('[data-exam-layout="v1"]').waitFor({ timeout: 30000 });
    return { ctx, page };
  }
  const option = (page, i) => page.locator('[role="radiogroup"] [role="radio"]').nth(i);
  const queue = (page) => page.evaluate((id) => JSON.parse(localStorage.getItem(`cl_mock_queue_${id}`) || '{}'), ATTEMPT);
  const state = { status: 'in_progress', remainingMs: 3_590_000 };

  // ---------------------------------------------------------------- S-1 / S-2 signed out, then signed in again
  {
    let mode = 'signed_out';
    let saves = 0;
    const { ctx, page } = await player(async (name) => {
      if (name === 'save-answer') {
        saves++;
        return mode === 'signed_out' ? { status: 401, body: { success: false, code: 'AUTH_REQUIRED' } } : { status: 200, body: { success: true } };
      }
      if (name === 'attempt-state') return mode === 'signed_out' ? { status: 401, body: { success: false, code: 'AUTH_REQUIRED' } } : { status: 200, body: { success: true, ...state } };
      return { status: 200, body: { success: true } };
    });
    await option(page, 1).click();
    await page.locator('[data-session-notice="signed_out"]').waitFor({ timeout: 15000 });
    const href = await page.locator('[data-sign-in-again]').getAttribute('href');
    const chip = await page.locator('[data-save-status]').first().getAttribute('data-save-status');
    const text = await page.locator('body').innerText();
    const q1 = await queue(page);
    const savesAtPause = saves;
    await page.waitForTimeout(4000);
    check('S-1 signed out: "Sign in again" back to the same test, chip signed out, never time over', /^\/auth\/login\?next=%2Fmock-tests%2Ffx-test%2Ftake$/.test(href || '') && chip === 'signed_out' && !/Time is over/.test(text), `href ${href} · chip ${chip}`);
    check('S-1 the answer stays on this device; nothing is sent while paused', Object.keys(q1).length === 1 && saves === savesAtPause, `queue ${Object.keys(q1).length} · saves ${savesAtPause} → ${saves}`);
    // the student signs in again (in a real run: the login page brings them back here); a state check after 5 s resumes
    mode = 'ok';
    await page.waitForTimeout(5200);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.locator('[data-save-status="saved"]').first().waitFor({ timeout: 15000 });
    const q2 = await queue(page);
    const gone = (await page.locator('[data-session-notice]').count()) === 0;
    check('S-2 signed in again: autosave resumes, the paused answer is sent, notice and queue clear', gone && Object.keys(q2).length === 0 && saves > savesAtPause, `saves ${saves} · queue ${Object.keys(q2).length}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------- S-3 ordered saves
  {
    let onWire = 0;
    let maxOnWire = 0;
    const bodies = [];
    let held = null;
    const { ctx, page } = await player(async (name, req) => {
      if (name !== 'save-answer') return name === 'attempt-state' ? { status: 200, body: { success: true, ...state } } : { status: 200, body: { success: true } };
      const body = JSON.parse(req.postData() || '{}');
      bodies.push(body.selectedOption);
      onWire++;
      maxOnWire = Math.max(maxOnWire, onWire);
      await new Promise((r) => setTimeout(r, bodies.length === 1 ? 1500 : 100)); // the first save is slow
      held = body.selectedOption;
      onWire--;
      return { status: 200, body: { success: true } };
    });
    await option(page, 0).click();
    await page.waitForTimeout(400);
    await option(page, 2).click();
    await page.waitForTimeout(4000);
    check('S-3 one save per question on the wire; the server keeps the newest tap', maxOnWire === 1 && bodies.length >= 2 && held === bodies[bodies.length - 1] && held !== bodies[0], `max on wire ${maxOnWire} · sent ${bodies.join(' → ')} · server ${held}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------- S-4 exam error screen
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/dev/exam-error-fixture`, { waitUntil: 'load', timeout: 120000 });
    await page.locator('[data-exam-error]').waitFor({ timeout: 30000 });
    const noHome = (await page.getByText(/Go Home/i).count()) === 0 && (await page.locator('[data-exam-error] a[href="/"]').count()) === 0;
    const copy = await page.locator('[data-exam-error]').innerText();
    await page.evaluate(() => { window.__beforeResume = 1; });
    const nav = page.waitForEvent('framenavigated', { timeout: 15000 }).then(() => true, () => false);
    await page.locator('[data-resume-test]').click();
    const reloaded = (await nav) && (await page.evaluate(() => window.__beforeResume === undefined).catch(() => true));
    check('S-4 exam error screen: no "Go Home", "Resume test" reloads, the timer keeps running', noHome && reloaded && /timer keeps running/.test(copy), `no home ${noHome} · reloaded ${reloaded}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------- S-5 answers not received (D3)
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.addInitScript((id) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const q = (o, t) => ({ selectedOption: o, isMarkedForReview: false, timeSpentSeconds: 10, timestamp: t });
      localStorage.setItem(`cl_mock_queue_${id}`, JSON.stringify({ 'fx-q-3': { mockQuestionId: 'fx-q-3', ...q('B', 1) }, 'fx-q-9': { mockQuestionId: 'fx-q-9', ...q('A', 2) } }));
      localStorage.setItem(`cl_mock_unsent_${id}`, JSON.stringify({ 'fx-q-7': { mockQuestionId: 'fx-q-7', ...q('C', 3) } }));
    }, ATTEMPT);
    await page.route('**/api/assessment/attempt-state**', (route) =>
      route.fulfill(json(200, { success: true, status: 'submitted', remainingMs: 0, saveWindowMs: 0, answers: { 'fx-q-9': { selectedOption: 'A', isMarkedForReview: false }, 'fx-q-7': { selectedOption: 'D', isMarkedForReview: false } }, orders: { 'fx-q-3': 3, 'fx-q-7': 7, 'fx-q-9': 9 } })),
    );
    await page.goto(`${BASE}/dev/unsent-notice-fixture`, { waitUntil: 'load', timeout: 120000 });
    const notice = page.locator('[data-unsent-notice]');
    await notice.waitFor({ timeout: 15000 });
    const text = (await notice.innerText()).trim();
    const left = await page.evaluate((id) => [localStorage.getItem(`cl_mock_queue_${id}`), localStorage.getItem(`cl_mock_unsent_${id}`)], ATTEMPT);
    check('S-5 the notice names exactly the answers not received (3 and 7; 9 reached the server)', text === '2 answers were not received by the server before the time limit, so they were not counted: Questions 3 and 7.', text);
    check('S-5 the device copies are cleared once the student has been told', left[0] === null && left[1] === null, JSON.stringify(left));
    await ctx.close();
  }

  // ---------------------------------------------------------------- S-6 countdown re-sync
  {
    const { ctx, page } = await player(async (name) => (name === 'attempt-state' ? { status: 200, body: { success: true, status: 'in_progress', remainingMs: 1_800_000 } } : { status: 200, body: { success: true } }), '?remaining=3600');
    await page.waitForTimeout(1500);
    const label = await page.locator('[data-exam-topbar] [role="timer"]').getAttribute('aria-label');
    const s = secondsOf(label);
    check('S-6 the countdown follows the server (≈ 30:00, not 60:00)', s > 1780 && s <= 1800, `${label}`);
    await ctx.close();
  }

  check('S-7 isolation: no request left this machine', external === 0, `${external} external`);
  await browser.close();
  console.log(`\nRESIL-MOCK-PAGES: ${passes}/${passes + fails} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL  harness — ${String(e && e.message ? e.message : e).slice(0, 400)}`);
  process.exit(1);
});
