/**
 * ADMIN-POLISH — Questions › Review in a real browser (Chrome), on the local fixture build, with invented questions and
 * the admin's own shell around it (?shell=1). No sign-in, no database, nothing leaves the machine.
 * Local fixture build only:  EXAM_UX_FIXTURE=1 npx next build && EXAM_UX_FIXTURE=1 npx next start -p 3111
 *
 * The page calls the EXISTING guarded server actions. Here they run for real (no session, so the server refuses), and this
 * script replaces each answer in the browser with the answer the test needs — so the page is tested against what the
 * server can really say, and every call it makes is recorded (which action, which ids, one at a time).
 *
 *   E-1 drawer → tick all 6 → Approve & next: "Approving…" while the server works, "Approved" only after it answered,
 *       the toast, the next question opens with its checks cleared, the counts change, the row is tinted
 *   E-2 the approve error path: the button comes back, the reason is shown, never "Approved"
 *   E-3 key A (admin) runs the same flow; keys do nothing while the focus is in the search box (drawer closed)
 *   E-4 publish 2 approved + 1 not approved → "2 approved will publish, 1 not approved will be skipped" → confirm (copy) →
 *       progress "N of 2" moves only on server answers → "2 published ✓"; rows fade out; counts change; 2 calls, 1 id each
 *   E-5 a partial failure is listed with its reason; a sign-in refusal stops the run (the rest are not sent)
 *   E-6 Ready to publish → "Publish all 2 approved" with nothing selected (it still confirms first)
 *   E-7 J on a slow read: the skeleton (question + 4 options) inside the body while the header and footer stay; the
 *       read-ahead of the neighbours carries no review session (no viewed mark); K reads with the session
 *   E-8 checkbox §19 computed styles (20 px, 6 px, #858C9C, blue when ticked, focus glow); staff view: no Tick all, no Publish
 *   E-10 ADMIN-POLISH-2 (owner, 28 Dec 2026): at 1920×1080 the header, question, 4 options, explanation, check chips and
 *         the 6 checks are all visible without scrolling (bounding boxes inside the drawer body; footer visible) for a
 *         plain and an imported question; options ~46 px with "Correct" on the same line; no card, no "Question 1";
 *         "Your checks" title + Tick all inside the box; drawer 760 px (full width on a phone); short passed chips;
 *         the sticky toolbar pinned: opaque, shadow, nothing of the list above or behind it; "Approve N you've opened":
 *         ONE call, confirm → "Approving N…" (no counter) → "N approved ✓" + the refusal with its reason
 *   E-9 reduced motion: no slide / fade transitions; nothing sent off the machine
 * Run: node scripts/live/test_admin_polish_pages.cjs [http://localhost:3111] [--shots=<dir outside the repo>] [--channel=msedge]
 */
const fs = require('fs');
const path = require('path');

const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3111').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
const SHOT_DIR = (process.argv.find((a) => a.startsWith('--shots=')) || '').slice(8);
if (SHOT_DIR && path.resolve(SHOT_DIR).startsWith(path.resolve(__dirname, '..', '..'))) throw new Error('screenshots go outside the repo');
const CHANNEL = (process.argv.find((a) => a.startsWith('--channel=')) || '--channel=chrome').slice(10);
let fails = 0;
let passes = 0;
const check = (name, ok, info) => {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info !== undefined && info !== '' ? ' — ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''}`);
};
const isLocal = (u) => /^(data|blob):/.test(u) || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(u).hostname);
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STEM = {
  q600: 'A shopkeeper raises a price by 20%',
  q601: 'What is 35% of 240?',
  q605: 'Which number is wrong in the series',
  q606: 'A train 150 m long passes a pole',
};

/** what kind of call a server-action body is (the args are JSON) */
function classify(body) {
  let a;
  try {
    a = JSON.parse(body);
  } catch {
    return { kind: 'other' };
  }
  if (!Array.isArray(a)) return { kind: 'other' };
  if (a.length === 4 && typeof a[0] === 'string' && (a[3] === 'button' || a[3] === 'key_A')) return { kind: 'approve', id: a[0], via: a[3], checklist: a[1] };
  if (a.length === 1 && Array.isArray(a[0])) return { kind: 'bulkPublish', ids: a[0] };
  if (a.length === 2 && Array.isArray(a[0])) return { kind: 'approveSeen', ids: a[0] };
  return { kind: 'other', args: a };
}

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: CHANNEL, headless: true });
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });
  let external = 0;

  /** open a fixture screen; `answer(call)` returns { delay, json } for each server-action call (recorded in calls) */
  const open = async (screen, { viewport = { width: 1440, height: 900 }, reduce = false, dpr = 1, answer = () => null } = {}) => {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: dpr, reducedMotion: reduce ? 'reduce' : 'no-preference' });
    const page = await ctx.newPage();
    const calls = [];
    let inFlight = 0;
    let maxInFlight = 0;
    page.on('request', (r) => {
      if (!isLocal(r.url())) external++;
    });
    // the fixture's picture links are made up: a small drawing stands in for each (as in the STEP3-ALIGN pages test)
    await page.route('**/media/questions/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90" fill="none" stroke="#333" stroke-width="3"><path d="M10 80 60 10l50 70zM35 45h50M60 80 35 45M60 80l25-35"/></svg>' }));
    await page.route('**/dev/questions-fixture**', async (route) => {
      const req = route.request();
      if (req.method() !== 'POST' || !req.headers()['next-action']) return route.continue();
      const call = classify(req.postData() || '');
      calls.push(call);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        const real = await route.fetch(); // the real guarded action (refuses: no session)
        let body = await real.text();
        const want = answer(call, calls.length);
        if (want) {
          if (want.delay) await new Promise((r) => setTimeout(r, want.delay));
          const lines = body.split('\n');
          const at = lines.findIndex((l) => /^1:/.test(l));
          if (at < 0) throw new Error(`unexpected action answer: ${body.slice(0, 120)}`);
          lines[at] = `1:${JSON.stringify(want.json)}`;
          body = lines.join('\n');
        }
        await route.fulfill({ status: real.status(), headers: real.headers(), body });
      } finally {
        inFlight--;
      }
    });
    const r = await page.goto(`${BASE}/dev/questions-fixture?screen=${screen}&shell=1`, { waitUntil: 'load', timeout: 120000 });
    if (!r || r.status() !== 200) throw new Error(`fixture answered ${r && r.status()} — build and start with EXAM_UX_FIXTURE=1`);
    await page.waitForTimeout(600);
    return { ctx, page, calls, max: () => maxInFlight };
  };
  const shot = async (page, name, opts = {}) => {
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), ...opts });
  };
  const text = async (page, sel) => ((await page.locator(sel).first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
  const tab = (page, label) => page.locator('[data-review-chips] [role="tab"], [data-review-chips] button').filter({ hasText: label }).first();
  const count = async (page, label) => Number(((await tab(page, label).innerText()).match(/(\d+)\s*$/) || [])[1]);
  const row = (page, stem) => page.locator('[data-review-row]').filter({ hasText: stem }).first();
  const drawer = (page) => page.locator('dialog[open]').filter({ has: page.locator('[data-review-footer]') }).first();
  const tickAll6 = async (page) => {
    const boxes = page.locator('[data-review-checklist] input[type="checkbox"]');
    for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check();
  };
  const ok = (json) => ({ json });
  const approved = { success: true, data: { lifecycleStatus: 'APPROVED' } };
  const published = (one) => ({ success: true, data: { done: one, failed: [] } });

  try {
    // ------------------------------------------------------------------------------------------------ E-1 approve
    {
      const { ctx, page, calls } = await open('review-panel', { answer: (c) => (c.kind === 'approve' ? { delay: 1200, json: approved } : null) });
      await shot(page, '01-drawer-1440');
      const head = await text(page, 'dialog[open] header, dialog[open] [data-review-position]');
      check('E-1 drawer header: "1 of 4" and the tags in one row', /1 of 4/.test(await text(page, '[data-review-position]')) && (await page.locator('[data-review-tags] > *').count()) >= 3 && /Percentage · Easy/.test(await text(page, '[data-review-tags]')), await text(page, '[data-review-tags]'));
      check('E-1 no "Answer: Option" line, no "Not answered" chip; the correct option says Correct', (await page.locator('[data-review-panel] h3').filter({ hasText: /^Answer$/ }).count()) === 0 && !/No answer key|Answer\s*Option [A-D]/.test(await text(page, '[data-review-panel]')) && !/Not answered/.test(await text(page, '[data-review-panel]')) && /Correct/.test(await text(page, '[data-review-panel]')));
      const btn = page.locator('dialog[open] button[data-approve-state]').first();
      check('E-1 Approve & next disabled until all 6 are ticked', await btn.isDisabled());
      await shot(page, '05-checks-unticked', { clip: (await page.locator('[data-review-checklist]').boundingBox()) || undefined });
      const before = { review: await count(page, 'Waiting for review'), ready: await count(page, 'Ready to publish') };
      await tickAll6(page);
      await page.waitForTimeout(300);
      await page.locator('[data-review-checklist] input[type="checkbox"]').first().focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await shot(page, '06-checks-ticked-focus', { clip: (await page.locator('[data-review-checklist]').boundingBox()) || undefined });
      check('E-1 enabled after the 6 ticks', !(await btn.isDisabled()));
      await btn.click();
      await page.waitForTimeout(250);
      const busy = await btn.getAttribute('data-approve-state');
      check('E-1 "Approving…" while the server works; a second click is impossible', busy === 'busy' && /Approving…/.test(await btn.innerText()) && (await btn.getAttribute('aria-disabled')) === 'true');
      await shot(page, '07-approve-busy', { clip: (await page.locator('[data-review-footer]').boundingBox()) || undefined });
      await page.waitForSelector('dialog[open] button[data-approve-state="done"]', { timeout: 5000 });
      check('E-1 "Approved" only after the server answered', calls.filter((c) => c.kind === 'approve').length === 1 && /Approved/.test(await btn.innerText()));
      await shot(page, '08-approve-done', { clip: (await page.locator('[data-review-footer]').boundingBox()) || undefined });
      const toast = await text(page, '[data-review-toast]');
      check('E-1 toast "Approved · opening the next question"', toast === 'Approved · opening the next question', toast);
      const after = { review: await count(page, 'Waiting for review'), ready: await count(page, 'Ready to publish') };
      check('E-1 counts change (Waiting −1, Ready to publish +1); the row is tinted', after.review === before.review - 1 && after.ready === before.ready + 1 && (await row(page, STEM.q600).getAttribute('data-row-state')) === 'decided', { before, after });
      await page.waitForFunction(() => /What is 35% of 240/.test(document.querySelector('[data-review-panel]')?.textContent || ''), null, { timeout: 5000 });
      const ticked = await page.locator('[data-review-checklist] input[type="checkbox"]:checked').count();
      check('E-1 the next question opens with its checks cleared', ticked === 0 && /Approve & next/.test(await page.locator('dialog[open] button[data-approve-state]').first().innerText()));
      const a = calls.find((c) => c.kind === 'approve');
      check('E-1 the approval sent this question with all 6 ticked, via the button', a && a.id === id(600) && a.via === 'button' && Object.values(a.checklist || {}).filter((v) => v === true).length === 6);
      await ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-2 error
    {
      const { ctx, page } = await open('review-panel', { answer: (c) => (c.kind === 'approve' ? { delay: 400, json: { success: false, errorCode: 'QF_CHECKLIST_INCOMPLETE', error: 'This question changed since you opened it. Read it again before approving.' } } : null) });
      await tickAll6(page);
      const btn = page.locator('dialog[open] button[data-approve-state]').first();
      await btn.click();
      await page.waitForSelector('[data-review-footer] [role="alert"]', { timeout: 5000 });
      await page.waitForTimeout(300);
      check('E-2 error: the button comes back, the reason shows, never "Approved"', (await btn.getAttribute('data-approve-state')) === 'idle' && /changed since you opened it/.test(await text(page, '[data-review-footer] [role="alert"]')) && (await page.locator('[data-review-toast]').count()) === 0);
      await shot(page, '09-approve-error', { clip: (await page.locator('[data-review-footer]').boundingBox()) || undefined });
      await ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-3 key A, typing
    {
      const { ctx, page, calls } = await open('review', { answer: (c) => (c.kind === 'approve' ? { json: approved } : null) });
      await page.locator('[data-review-search] input, input[data-review-search]').first().fill('jk');
      await page.keyboard.press('j');
      check('E-3 keys do nothing while typing in the search box (no drawer)', (await page.locator('dialog[open] [data-review-footer]').count()) === 0);
      await page.locator('[data-review-search] input, input[data-review-search]').first().fill('');
      await row(page, STEM.q600).locator('button').first().click();
      await page.waitForSelector('[data-review-panel]');
      await page.locator('[data-review-panel] h3').first().focus();
      await page.keyboard.press('a');
      await page.waitForSelector('dialog[open] button[data-approve-state="done"]', { timeout: 5000 });
      const a = calls.find((c) => c.kind === 'approve');
      check('E-3 key A (admin): the six confirmed and the same approve flow', a && a.via === 'key_A' && Object.values(a.checklist).every((v) => v === true));
      await ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-4 publish 2 + 1 skipped
    {
      const { ctx, page, calls, max } = await open('review', { answer: (c) => (c.kind === 'bulkPublish' ? { delay: 900, json: published(c.ids) } : null) });
      await tab(page, 'All').click();
      await page.waitForTimeout(200);
      await shot(page, '02-list-1440');
      for (const s of [STEM.q605, STEM.q606, STEM.q601]) await row(page, s).locator('input[type="checkbox"]').check();
      await page.waitForTimeout(300); // the tick's 150 ms pop has finished
      const bar = await text(page, '[data-review-bulk]');
      check('E-4 toolbar: "3 selected" and "2 approved will publish, 1 not approved will be skipped"', /3 selected/.test(bar) && /2 approved will publish, 1 not approved will be skipped/.test(bar), bar.slice(0, 160));
      const pub = page.locator('[data-review-bulk-publish]');
      check('E-4 the toolbar Publish is the blue primary (approved in the selection)', /adm-btn-primary/.test((await pub.getAttribute('class')) || ''));
      await shot(page, '03-toolbar-selection');
      const before = { ready: await count(page, 'Ready to publish'), all: await count(page, 'All') };
      await pub.click();
      await page.waitForSelector('[data-publish-phase="confirm"]');
      const dlg = await text(page, 'dialog[open]:has([data-publish-phase])');
      check('E-4 confirm: "Publish 2 approved questions?", "them", the skipped one, keep-open', /Publish 2 approved questions\?/.test(dlg) && /Students will see them/.test(dlg) && /1 selected question isn't approved yet and will be skipped/.test(dlg) && /Keep this window open until it finishes/.test(dlg), dlg.slice(0, 200));
      await shot(page, '10-publish-confirm');
      await page.locator('dialog[open] button').filter({ hasText: /^Publish 2$/ }).click();
      await page.waitForSelector('[data-publish-phase="progress"]');
      const c0 = await text(page, '[data-publish-count]');
      await page.waitForTimeout(1100);
      const c1 = await text(page, '[data-publish-count]');
      await shot(page, '11-publish-progress');
      check('E-4 progress counts only server answers ("0 of 2" → "1 of 2")', c0 === '0 of 2' && c1 === '1 of 2', [c0, c1]);
      await page.waitForSelector('[data-publish-phase="done"]', { timeout: 6000 });
      const done = await text(page, '[data-publish-result]');
      check('E-4 done: "2 published ✓"', done === '2 published ✓', done);
      await shot(page, '12-publish-done');
      const bp = calls.filter((c) => c.kind === 'bulkPublish');
      check('E-4 two calls, one approved id each, one at a time; the not-approved one never sent', bp.length === 2 && bp.every((c) => c.ids.length === 1) && bp.flatMap((c) => c.ids).sort().join() === [id(605), id(606)].join() && max() === 1, bp);
      await page.locator('dialog[open] button').filter({ hasText: /^Done$/ }).click();
      await page.waitForTimeout(700);
      const after = { ready: await count(page, 'Ready to publish'), all: await count(page, 'All') };
      check('E-4 the published rows leave; Ready to publish / All counts change', (await row(page, STEM.q605).count()) === 0 && (await row(page, STEM.q606).count()) === 0 && after.ready === before.ready - 2 && after.all === before.all - 2, { before, after });
      await ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-5 failure, stop
    {
      const { ctx, page, calls } = await open('review', { answer: (c) => (c.kind === 'bulkPublish' ? { json: c.ids[0] === id(605) ? { success: true, data: { done: [], failed: [{ id: id(605), message: 'Only approved questions can be published.' }] } } : published(c.ids) } : null) });
      await tab(page, 'Ready to publish').click();
      await page.locator('[data-review-bulk-publish]').click();
      await page.locator('dialog[open] button').filter({ hasText: /^Publish 2$/ }).click();
      await page.waitForSelector('[data-publish-phase="done"]', { timeout: 6000 });
      const f = await text(page, '[data-publish-failed]');
      check('E-5 a partial failure: "1 published ✓" and the other listed with its reason', (await text(page, '[data-publish-result]')) === '1 published ✓' && /Which number is wrong[\s\S]*Only approved questions can be published\./.test(f), f.slice(0, 160));
      await shot(page, '13-publish-partial');
      await ctx.close();
      const s = await open('review', { answer: (c) => (c.kind === 'bulkPublish' ? { json: { ok: false, success: false, error: 'UNAUTHORIZED', code: 'UNAUTHORIZED', message: 'Your session ended. Sign in again.' } } : null) });
      await tab(s.page, 'Ready to publish').click();
      await s.page.locator('[data-review-bulk-publish]').click();
      await s.page.locator('dialog[open] button').filter({ hasText: /^Publish 2$/ }).click();
      await s.page.waitForSelector('[data-publish-stopped]', { timeout: 6000 });
      const stop = await text(s.page, '[data-publish-stopped]');
      check('E-5 a sign-in refusal stops the run: 1 call, the rest not sent and still approved', s.calls.filter((c) => c.kind === 'bulkPublish').length === 1 && /Stopped: Your session ended/.test(stop) && /2 questions were not published\. They stay approved/.test(stop), { calls: s.calls.length, stop });
      await s.ctx.close();
      void calls;
    }
    // ------------------------------------------------------------------------------------------------ E-6 publish all
    {
      const { ctx, page, calls } = await open('review', { answer: (c) => (c.kind === 'bulkPublish' ? { json: published(c.ids) } : null) });
      await tab(page, 'Ready to publish').click();
      const pub = page.locator('[data-review-bulk-publish]');
      check('E-6 Ready to publish, nothing selected: "Publish all 2 approved"', (await text(page, '[data-review-bulk-publish]')) === 'Publish all 2 approved' && (await page.locator('[data-review-row] input[type="checkbox"]:checked').count()) === 0);
      await shot(page, '04-ready-to-publish');
      await pub.click();
      check('E-6 it still confirms first (no call yet)', (await page.locator('[data-publish-phase="confirm"]').count()) === 1 && calls.length === 0);
      await page.locator('dialog[open] button').filter({ hasText: /^Publish 2$/ }).click();
      await page.waitForSelector('[data-publish-phase="done"]', { timeout: 6000 });
      check('E-6 publish all → "2 published ✓"', (await text(page, '[data-publish-result]')) === '2 published ✓');
      await ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-7 J / K
    {
      const { ctx, page } = await open('review-slow');
      await page.waitForSelector('[data-review-panel]', { timeout: 5000 });
      await page.waitForTimeout(400);
      const reads0 = await page.evaluate(() => window.__reviewReads || []);
      check('E-7 opened with the session; neighbours read ahead WITHOUT the session (no viewed mark)', reads0.filter((r) => r.session).map((r) => r.id).join() === id(600) && reads0.some((r) => !r.session && r.id === id(601)), reads0);
      await page.keyboard.press('j');
      await page.waitForTimeout(250);
      const sk = await page.locator('[data-review-skeleton]').count();
      const keeps = (await page.locator('dialog[open] [data-review-footer]').count()) === 1 && /2 of 4/.test(await text(page, '[data-review-position]'));
      check('E-7 J on a slow read: the skeleton in the body, header and footer stay, never "Loading…"', sk === 1 && keeps && !/Loading…/.test(await text(page, 'dialog[open]')));
      await shot(page, '14-skeleton');
      await page.waitForSelector('[data-review-panel]', { timeout: 5000 });
      check('E-7 then the next question', /What is 35% of 240/.test(await text(page, '[data-review-panel]')));
      await page.keyboard.press('k');
      await page.waitForFunction(() => /A shopkeeper/.test(document.querySelector('[data-review-panel]')?.textContent || ''), null, { timeout: 5000 });
      const reads1 = await page.evaluate(() => window.__reviewReads || []);
      check('E-7 K back: read with the session (a cached copy is never shown as it is)', reads1.filter((r) => r.session).map((r) => r.id).join() === [id(600), id(601), id(600)].join() && /A shopkeeper/.test(await text(page, '[data-review-panel]')), reads1);
      await ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-8 checkbox, staff
    {
      // 2× screen: Chrome snaps a 1.5 px border to whole device pixels (1 px on a 1× screen, 1.5 px at 2×)
      const { ctx, page } = await open('review-panel', { dpr: 2 });
      const box = page.locator('[data-review-checklist] input[type="checkbox"]').first();
      const st = () => box.evaluate((el) => { const s = getComputedStyle(el); return { w: s.width, h: s.height, r: s.borderTopLeftRadius, b: s.borderTopColor, bw: s.borderTopWidth, bg: s.backgroundColor, sh: s.boxShadow, ap: s.appearance }; });
      const s0 = await st();
      // the declared width is 1.5 px (§19); Chrome draws a 1.5 px border as 1 px at 1× and 2× (it does so on a bare page too)
      const declared = await page.evaluate(() => { for (const sh of document.styleSheets) { try { for (const r of sh.cssRules) if (r.selectorText === '[data-admin-shell] input[type="checkbox"]:not([data-student-preview] *)') { const m = /border: (\S+) solid var\(--color-check-border\)/.exec(r.cssText); if (m) return m[1]; } } catch { /* cross-origin */ } } return null; });
      check('E-8 checkbox: 20 px, 6 px radius, #858C9C border declared 1.5 px, appearance none', s0.w === '20px' && s0.h === '20px' && s0.r === '6px' && s0.b === 'rgb(133, 140, 156)' && declared === '1.5px' && s0.ap === 'none', { ...s0, declared, chromeDraws: s0.bw });
      await page.locator('[data-review-tick-all]').click();
      await page.waitForTimeout(250);
      const s1 = await st();
      await box.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      const s2 = await st();
      check('E-8 ticked = cl-blue; focus-visible = the glow; Tick all ticks only (no call)', s1.bg !== s0.bg && /rgb\(71, 91, 255\)/.test(s1.bg) && /0px 0px 0px 4px/.test(s2.sh) && /rgba\(71, 91, 255, 0\.3\)|color\(srgb 0\.278\d* 0\.356\d* 1 \/ 0\.3\)/.test(s2.sh) && (await page.locator('dialog[open] button[data-approve-state="idle"]').count()) === 1, { s1: s1.bg, s2: s2.sh });
      await ctx.close();
      const staff = await open('review-staff-panel');
      check('E-8 staff view: no Tick all, no toolbar Publish', (await staff.page.locator('[data-review-tick-all]').count()) === 0 && (await staff.page.locator('[data-review-bulk-publish]').count()) === 0);
      await staff.ctx.close();
      const s1280 = await open('review-panel', { viewport: { width: 1280, height: 800 } });
      await shot(s1280.page, '15-drawer-1280');
      await s1280.ctx.close();
      const l1280 = await open('review', { viewport: { width: 1280, height: 800 } });
      await shot(l1280.page, '16-list-1280');
      await l1280.ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-10 ADMIN-POLISH-2
    {
      /** every part's box inside the drawer body's visible area (scrollTop 0) and the footer inside the window */
      const fits = (page) =>
        page.evaluate(() => {
          const dlg = document.querySelector('dialog[open]');
          const bodyEl = dlg.querySelector('[data-review-panel]').closest('.overflow-y-auto');
          const b = bodyEl.getBoundingClientRect();
          const box = (sel) => [...dlg.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
          const parts = {
            header: box('[data-review-position], [data-review-tags]'),
            stem: box('[data-review-stem]'),
            options: box('[data-review-option]'),
            explanation: [...dlg.querySelectorAll('[data-review-panel] section')].filter((x) => /Explanation/.test(x.textContent)).map((e) => e.getBoundingClientRect()),
            chips: box('[data-review-checks]'),
            checks: box('[data-review-checklist]'),
          };
          const out = {};
          for (const [k, rs] of Object.entries(parts)) out[k] = rs.length > 0 && rs.every((r) => r.height > 0 && r.top >= (k === 'header' ? 0 : b.top - 0.5) && r.bottom <= (k === 'header' ? b.top : b.bottom + 0.5));
          const f = dlg.querySelector('[data-review-footer]').getBoundingClientRect();
          out.footer = f.bottom <= window.innerHeight + 0.5 && f.top >= b.bottom - 0.5;
          out.options4 = parts.options.length === 4;
          out.labels6 = [...dlg.querySelectorAll('[data-review-checklist] label')].filter((l) => { const r = l.getBoundingClientRect(); return r.bottom <= b.bottom + 0.5; }).length === 6;
          out.scrollTop = bodyEl.scrollTop;
          out.room = Math.round(b.bottom - Math.max(...Object.values(parts).flat().map((r) => r.bottom)));
          return out;
        });
      const big = await open('review-panel', { viewport: { width: 1920, height: 1080 } });
      const f600 = await fits(big.page);
      check('E-10 1920×1080 plain question: header, question, 4 options, explanation, chips, 6 checks, footer — no scrolling', Object.entries(f600).every(([k, v]) => (k === 'scrollTop' ? v === 0 : k === 'room' ? v >= 0 : v === true)), f600);
      await shot(big.page, '20-drawer-1920x1080');
      const geo = await big.page.evaluate(() => {
        const dlg = document.querySelector('dialog[open]');
        const rows = [...dlg.querySelectorAll('[data-review-option]')].map((li) => { const r = li.getBoundingClientRect(); const t = li.querySelector('[data-review-correct]'); const k = li.querySelector('[aria-hidden="true"]').getBoundingClientRect(); const tr = t && t.getBoundingClientRect(); return { h: Math.round(r.height), right: li.hasAttribute('data-right'), tag: tr ? { inRow: tr.top >= r.top && tr.bottom <= r.bottom, sameLine: Math.abs((tr.top + tr.bottom) / 2 - (k.top + k.bottom) / 2) <= 3, atEnd: r.right - tr.right <= 20 } : null }; });
        const box = dlg.querySelector('[data-review-checklist]').getBoundingClientRect();
        const title = dlg.querySelector('[data-review-checklist] .cl-rq-checks-title').getBoundingClientRect();
        const tick = dlg.querySelector('[data-review-tick-all]').getBoundingClientRect();
        const chips = [...dlg.querySelectorAll('[data-review-checks] [data-check="ok"]')].map((c) => c.textContent.replace(/passed/, '').replace(/[✓\s]+/g, ' ').trim());
        return { rows, inside: title.top >= box.top + 1 && tick.top >= box.top + 1 && tick.right <= box.right, oneRow: Math.abs((title.top + title.bottom) / 2 - (tick.top + tick.bottom) / 2) <= 4, tickRight: tick.left > title.right, width: Math.round(dlg.getBoundingClientRect().width), card: dlg.querySelectorAll('[data-review-panel] article').length, q1: /Question 1/.test(dlg.querySelector('[data-review-panel]').textContent), chips };
      });
      check('E-10 options ~46 px; "Correct" on the right option\'s own line, at its end; no card, no "Question 1"', geo.rows.length === 4 && geo.rows.every((r) => r.h >= 44 && r.h <= 48) && geo.rows.filter((r) => r.tag).length === 1 && geo.rows.every((r) => !r.tag || (r.right && r.tag.inRow && r.tag.sameLine && r.tag.atEnd)) && geo.card === 0 && !geo.q1, geo);
      check('E-10 "Your checks": title left and "Tick all A" right in one row, inside the box', geo.inside && geo.oneRow && geo.tickRight, geo);
      check('E-10 drawer 760 px at 1920; passed chips short ("Answer key", "Explanation", "Topic mapped", "No duplicate", "Difficulty")', geo.width === 760 && ['Answer key', 'Explanation', 'Topic mapped', 'No duplicate', 'Difficulty'].every((c) => geo.chips.includes(c)) && geo.chips.length === 5, { width: geo.width, chips: geo.chips });
      // the imported question: AI-written explanation, a past-paper tag and the amber Hindi warning chip
      await big.page.keyboard.press('j');
      await big.page.waitForFunction(() => /What is 35%/.test(document.querySelector('[data-review-panel]')?.textContent || ''), null, { timeout: 15000 });
      await big.page.keyboard.press('j');
      await big.page.waitForFunction(() => /Find the next term/.test(document.querySelector('[data-review-panel]')?.textContent || ''), null, { timeout: 15000 });
      await big.page.waitForTimeout(500);
      const f602 = await fits(big.page);
      check('E-10 1920×1080 imported question (AI explanation, PYQ tag, warning chip): all visible without scrolling', Object.entries(f602).every(([k, v]) => (k === 'scrollTop' ? v === 0 : k === 'room' ? v >= 0 : v === true)), f602);
      await shot(big.page, '21-drawer-1920x1080-imported');
      await big.ctx.close();
      const mid = await open('review-panel', { viewport: { width: 1366, height: 768 } });
      await shot(mid.page, '22-drawer-1366x768');
      await mid.ctx.close();
      const phone = await open('review-panel', { viewport: { width: 375, height: 812 } });
      const pw = await phone.page.evaluate(() => Math.round(document.querySelector('dialog[open]').getBoundingClientRect().width));
      check('E-10 the drawer is the full width on a phone (375 px)', pw === 375, pw);
      await phone.ctx.close();

      // images: the 4th fixture question has a figure and an option-B image; both render in the drawer (BULK-IMPORT-IMAGES I-09)
      const im = await open('review-panel', { viewport: { width: 1366, height: 768 } });
      for (const want of [/What is 35%/, /Find the next term/, /An article marked/]) {
        await im.page.keyboard.press('j');
        await im.page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-review-panel]')?.textContent || ''), want.source, { timeout: 15000 });
      }
      await im.page.waitForFunction(() => [...document.querySelectorAll('dialog[open] [data-review-question] img')].filter((i) => i.complete && i.naturalWidth > 0).length >= 2, null, { timeout: 15000 }).catch(() => {});
      await im.page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'), null, { timeout: 15000 }).catch(() => {}); // J slides the next question in
      const settled = await im.page.evaluate(() => { const d = document.querySelector('dialog[open]'); const b = d.querySelector('[data-review-panel]').closest('.overflow-y-auto'); return b.scrollWidth <= b.clientWidth; });
      const pics = await im.page.evaluate(() => {
        const q = document.querySelector('dialog[open] [data-review-question]');
        const ok = (i) => !!i && i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().width > 0 && /^\/media\/questions\/[0-9a-f]{64}\.webp$/.test(new URL(i.src).pathname);
        const fig = [...q.querySelectorAll('img')].find((i) => i.alt === 'Figure for question 1' && !i.closest('[data-review-option]'));
        const optB = q.querySelector('[data-review-option="B"] img[alt="Option B image"]');
        const others = ['A', 'C', 'D'].filter((k) => q.querySelector(`[data-review-option="${k}"] img`)).length;
        return { figure: ok(fig), optionB: ok(optB), others, total: q.querySelectorAll('img').length };
      });
      pics.noSideScroll = settled;
      check('E-10 images in the drawer: the figure and the option-B image both render (loaded, our /media address), no sideways scroll', pics.figure && pics.optionB && pics.others === 0 && pics.noSideScroll, pics);
      await shot(im.page, '27-drawer-images-1366x768');
      await im.ctx.close();

      // the sticky toolbar, pinned while the list scrolls
      for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
        const l = await open('review', { viewport: vp });
        await row(l.page, STEM.q600).locator('input[type="checkbox"]').check();
        const pin = await l.page.evaluate(async () => {
          const bar = document.querySelector('[data-review-bulk]');
          // the fixture has 7 rows: copy them so the list is long enough to scroll under the pinned bar (as on a full queue)
          const list = document.querySelector('[data-review-row]').parentElement;
          const rows = [...list.querySelectorAll(':scope > [data-review-row]')];
          for (let k = 0; k < 4; k++) for (const r of rows) list.appendChild(r.cloneNode(true));
          let sc = bar.parentElement;
          while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
          const scroller = sc && sc !== document.body ? sc : document.scrollingElement;
          scroller.scrollTop = Math.min(scroller.scrollHeight - scroller.clientHeight, bar.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 400);
          await new Promise((r) => setTimeout(r, 400));
          const r = bar.getBoundingClientRect();
          const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
          const st = getComputedStyle(bar);
          const probe = [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + r.width / 2, r.top + 2]].map(([x, y]) => bar.contains(document.elementFromPoint(x, y)));
          // a row SHOWING between the scroll area's top and the bar (a row sliding under the opaque bar is hidden, not above it)
          const above = [...document.querySelectorAll('[data-review-row]')].filter((x) => { const q = x.getBoundingClientRect(); return Math.min(q.bottom, r.top) - Math.max(q.top, top) > 0.5; }).length;
          const under = [...document.querySelectorAll('[data-review-row]')].some((x) => { const q = x.getBoundingClientRect(); return q.top < r.bottom && q.bottom > r.top; });
          return { stuck: bar.hasAttribute('data-stuck'), atTop: Math.abs(r.top - top) <= 2, bg: st.backgroundColor, shadow: st.boxShadow, probe, above, under, scrolled: scroller.scrollTop };
        });
        check(`E-10 sticky toolbar ${vp.width}×${vp.height}: pinned at the top, opaque, shadow, nothing of the list above or behind it`, pin.scrolled > 0 && pin.stuck && pin.atTop && pin.bg === 'rgb(238, 240, 255)' && pin.shadow !== 'none' && pin.probe.every(Boolean) && pin.above === 0 && pin.under, pin);
        await shot(l.page, `23-sticky-toolbar-${vp.width}x${vp.height}`);
        await l.ctx.close();
      }

      // "Approve N you've opened": one call, confirm → "Approving N…" → "N approved ✓" + the refusal
      const seen = await open('review-panel', {
        viewport: { width: 1366, height: 768 },
        answer: (c) => (c.kind === 'approveSeen' ? { delay: 1500, json: { success: true, data: { done: [id(600)], failed: [{ id: id(601), message: 'This question was changed since you opened it. Open it again before approving.' }] } } } : null),
      });
      await seen.page.keyboard.press('j');
      await seen.page.waitForFunction(() => /What is 35%/.test(document.querySelector('[data-review-panel]')?.textContent || ''), null, { timeout: 15000 });
      await seen.page.keyboard.press('Escape');
      await seen.page.waitForTimeout(400);
      const opened = await text(seen.page, '[data-review-approve-seen]');
      await seen.page.locator('[data-review-approve-seen]').click();
      await seen.page.waitForSelector('[data-approve-seen-phase="confirm"]');
      const conf = await text(seen.page, 'dialog[open]');
      await shot(seen.page, '24-approve-opened-confirm-1366x768');
      await seen.page.locator('dialog[open] button').filter({ hasText: /^Approve 2$/ }).click();
      await seen.page.waitForSelector('[data-approve-seen-phase="progress"]');
      const prog = await text(seen.page, 'dialog[open]');
      const bars = await seen.page.locator('dialog[open] [role="progressbar"]').count();
      await shot(seen.page, '25-approve-opened-progress-1366x768');
      await seen.page.waitForSelector('[data-approve-seen-phase="done"]', { timeout: 15000 });
      const fin = await text(seen.page, 'dialog[open]');
      await shot(seen.page, '26-approve-opened-done-1366x768');
      const sent = seen.calls.filter((c) => c.kind === 'approveSeen');
      check('E-10 "Approve 2 you\'ve opened" → confirm "Approve 2 questions you opened?"', /Approve 2 you.ve opened/.test(opened) && /Approve 2 questions you opened\?/.test(conf), [opened, conf.slice(0, 80)]);
      check('E-10 while the ONE call runs: "Approving 2…", a ring, no counter and no bar', /Approving 2…/.test(prog) && !/\b\d+ of \d+\b/.test(prog) && bars === 0, prog.slice(0, 120));
      check('E-10 done: "1 approved ✓" and the refusal with its reason; exactly one call with both ids', /1 approved ✓/.test(fin) && /1 could not be approved\./.test(fin) && new RegExp(STEM.q601.replace(/[?%]/g, '.')).test(fin) && /changed since you opened it/.test(fin) && sent.length === 1 && sent[0].ids.length === 2, { fin: fin.slice(0, 200), sent });
      await seen.ctx.close();
    }
    // ------------------------------------------------------------------------------------------------ E-9 reduced motion
    {
      const full = await open('review-panel');
      const t0 = await full.page.locator('[data-review-panel]').evaluate((el) => getComputedStyle(el).transitionProperty);
      await full.ctx.close();
      const red = await open('review-panel', { reduce: true });
      const t1 = await red.page.locator('[data-review-panel]').evaluate((el) => ({ p: getComputedStyle(el).transitionProperty, d: getComputedStyle(el).transitionDuration }));
      check('E-9 reduced motion: the slide is gone (motion on: transform, opacity)', /transform/.test(t0) && (t1.p === 'all' || !/transform/.test(t1.p) || /0\.01ms|0s/.test(t1.d)), { on: t0, reduce: t1 });
      await red.ctx.close();
      check('E-9 nothing sent off the machine', external === 0, external);
    }
  } catch (e) {
    fails++;
    console.log(`FAIL  run error — ${e && e.message ? e.message.split('\n')[0] : e}`);
  } finally {
    await browser.close();
  }
  console.log(`\nADMIN-POLISH-PAGES: ${passes}/${passes + fails} passed`);
  process.exit(fails ? 1 : 0);
})();
