/**
 * STEP3-ALIGN — step 3 of the bulk importer in a real browser (Chrome), with invented questions and the admin's own shell
 * around it (?shell=1): scrolling, causes, filters, a row fixed in place, the copied CSV, "Start over", phone.
 * Local fixture build only:  EXAM_UX_FIXTURE=1 npx next build && EXAM_UX_FIXTURE=1 npx next start -p 3111
 * No sign-in, no database; the check that runs again is the fixture's own; nothing leaves the machine.
 *
 *   P-1 39 rows without an explanation: only the list scrolls, its header stays, ~4 rows fit, one cause, nothing to import yet
 *   P-2 the filters: names, rows, remembered after Edit CSV → paste again; P-3 "Next problem" in order and round again
 *   P-4 a row fixed in place: 10 characters stay a problem, HTML is text, a good one is ready; the copied CSV has the row
 *   P-5 "Start over" asks first, in step 3 and step 2; P-6 many causes, a picture row, underline
 *   P-9 IMPORTER-POLISH-B's parts: optional columns, right_pct decides the difficulty, past-paper details, the AI switch
 *   P-7 a low window and a phone: the page scrolls, no sideways scroll; P-8 nothing is sent anywhere
 * Run: node scripts/live/test_step3_align_pages.cjs [http://localhost:3111] [--shots] [--channel=msedge]
 */
const fs = require('fs');
const path = require('path');

const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3111').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
const SHOTS = process.argv.includes('--shots');
const CHANNEL = (process.argv.find((a) => a.startsWith('--channel=')) || '--channel=chrome').slice(10);
const SHOT_DIR = path.join(__dirname, '..', '..', 'docs', 'design', 'screens', 'step3-align');
let fails = 0;
let passes = 0;
const check = (name, ok, info) => {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info !== undefined && info !== '' ? ' — ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''}`);
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isLocal = (u) => /^(data|blob):/.test(u) || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(u).hostname);
const DESK = { width: 1600, height: 790 };
const PHONE = { width: 390, height: 844 };
const LONG = 'It means the same as the given word, so it is the best choice here.';

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: CHANNEL, headless: true });
  if (SHOTS) fs.mkdirSync(SHOT_DIR, { recursive: true });
  let external = 0;
  let posts = 0;
  const open = async (screen, viewport, extra = '') => {
    const phone = viewport.width < 768;
    const ctx = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    page.on('request', (r) => {
      if (!isLocal(r.url())) external++;
      if (r.method() !== 'GET') posts++;
    });
    // the fixture's picture links are made up: a small drawing stands in for each
    await page.route('**/media/questions/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90" fill="none" stroke="#333" stroke-width="3"><path d="M10 80 60 10l50 70zM35 45h50M60 80 35 45M60 80l25-35"/></svg>' }));
    const r = await page.goto(`${BASE}/dev/questions-fixture?screen=${screen}&shell=1${extra}`, { waitUntil: 'load', timeout: 120000 });
    if (!r || r.status() !== 200) throw new Error(`fixture answered ${r && r.status()} — build and start with EXAM_UX_FIXTURE=1`);
    await page.waitForTimeout(700);
    return { ctx, page };
  };
  const shot = async (page, name) => {
    if (SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) });
  };
  const text = async (page, sel) => ((await page.locator(sel).first().innerText()) || '').replace(/\s+/g, ' ').trim();
  const rowsOf = (page) => page.locator('[data-bulk-table] tr[data-row-index]').evaluateAll((l) => l.map((e) => Number(e.dataset.rowIndex)));
  /** how far each scroller can move, and whether the page moved with it */
  const scroll = (page) =>
    page.evaluate(() => {
      const a = document.querySelector('#admin-content');
      const b = document.querySelector('[data-bulk-table]');
      return { page: a.scrollHeight - a.clientHeight, list: b ? b.scrollHeight - b.clientHeight : null, wide: Math.max(document.documentElement.scrollWidth - innerWidth, a.scrollWidth - a.clientWidth) };
    });
  const filter = (page, k) => page.locator(`[data-filter="${k}"]`);

  // ------------------------------------------------------------------------------------------------ P-1 / P-2 / P-3 (desktop)
  {
    const { ctx, page } = await open('bulk8', DESK);
    await shot(page, '1-all-39-bad-desktop');
    const s = await scroll(page);
    check('P-1 1600×790: the page does not scroll, the list does', s.page === 0 && s.list > 200, s);
    const m = await page.evaluate(async () => {
      const b = document.querySelector('[data-bulk-table]');
      const head = b.querySelector('thead');
      const bar = document.querySelector('[data-bulk-import-bar]').getBoundingClientRect();
      const top = head.getBoundingClientRect().top;
      const box = b.getBoundingClientRect();
      const full = [...b.querySelectorAll('tr[data-row-index]')].filter((r) => r.getBoundingClientRect().bottom <= box.bottom + 1).length;
      const gap = Math.round(box.top - document.querySelector('[data-bulk-summary]').getBoundingClientRect().bottom);
      b.scrollTop = 900;
      await new Promise((r) => setTimeout(r, 100));
      const r = { full, gap, stays: Math.abs(head.getBoundingClientRect().top - top) < 1, moved: b.scrollTop, barInView: bar.bottom <= innerHeight, height: Math.round(b.querySelector('tr[data-row-index]').getBoundingClientRect().height) };
      b.scrollTop = 0;
      return r;
    });
    check('P-1 1600×790: the header row stays, the import bar is in view, no gap above the table', m.stays && m.moved > 800 && m.barInView && m.gap === 0, m);
    check('P-1 1600×790: about 4 rows fit', m.full >= 4, m.full);
    check('P-1 one cause, named once', /all 39 rows have no explanation \(at least 40 characters needed\)\./.test(await text(page, '[data-bulk-why]')) && (await page.locator('[data-bulk-cause]').count()) === 1, await text(page, '[data-bulk-why]'));
    check('P-1 nothing to import yet', /Nothing to import yet: 39 rows need a fix/.test(await text(page, '[data-bulk-import-bar]')) && (await page.getByRole('button', { name: /Import \d* ?as drafts/ }).isDisabled().catch(() => true)), await text(page, '[data-bulk-import-bar]'));
    const st = await page.locator('[data-bulk-status]').evaluateAll((l) => [...new Set(l.map((e) => e.innerText.trim()))]);
    check('P-1 the status names the cause', eq(st, ['No explanation']), st);
    const tag = await page.locator('[data-bulk-status] span').first().evaluate((e) => getComputedStyle(e).borderRadius);
    check('P-1 the status label is squared', tag === '0px', tag);
    const head = await page.locator('[data-bulk-table] th').allInnerTexts();
    check('P-1 no Answer column', eq(head.map((t) => t.trim().toLowerCase()), ['#', 'question', 'difficulty', 'topic', 'subtopic', 'status']), head.join(' | '));
    const names = await page.locator('[data-filter]').evaluateAll((l) => l.map((e) => [e.getAttribute('aria-label'), e.title, e.getBoundingClientRect().height >= 36, getComputedStyle(e).borderRadius !== '0px']));
    check('P-2 the filters are named and round', eq(names, [['All 39', 'All', true, true], ['Problems 39', 'Problems', true, true], ['Duplicates 0', 'Duplicates', true, true]]), names.map((n) => n[0]).join(', '));
    // "CSV checks (n)" opens below its line
    const line = () => page.locator('[data-bulk-csv-bar] button').first().evaluate((e) => Math.round(e.getBoundingClientRect().top));
    const before = await line();
    await page.locator('[aria-controls="bi-csv-checks"]').click();
    await page.waitForTimeout(150);
    check('P-1 opening "CSV checks" does not move its line; still one scroller', (await line()) === before && (await page.locator('#bi-csv-checks').isVisible()) && (await scroll(page)).page === 0, `${before}px`);
    await page.locator('[aria-controls="bi-csv-checks"]').click();
    // keyboard: the list itself can be focused and scrolled
    await page.locator('[data-bulk-table]').focus();
    await page.keyboard.press('End');
    await page.waitForTimeout(200);
    check('P-1 the keyboard scrolls the list', (await page.locator('[data-bulk-table]').evaluate((e) => e.scrollTop)) > 200);
    await ctx.close();
  }
  {
    const { ctx, page } = await open('bulk10', DESK);
    await shot(page, '2-mixed-desktop');
    const why = await text(page, '[data-bulk-why]');
    check('P-6 several causes: at most 3 named, the rest counted', (await page.locator('[data-bulk-cause]').count()) === 3 && /\+\d+ more/.test(why), why);
    check('P-6 no follow-on message anywhere', !/Skipped: (?:Gate|earlier)|earlier gate/.test(await page.locator('#admin-content').innerText()));
    const dom = await page.evaluate(() => ({ ran: window.__pwned !== undefined, img: document.querySelectorAll('img[src="x"]').length, u: document.querySelectorAll('[data-bulk-table] u').length, raw: /\[\[\/?u\]\]/.test(document.querySelector('[data-bulk-table]').innerText) }));
    check('P-6 HTML in a cell is text; underline is drawn', !dom.ran && dom.img === 0 && dom.u > 0 && !dom.raw, dom);
    await page.locator('[data-row-index="9"]').scrollIntoViewIfNeeded();
    const pic = await page.locator('[data-row-index="9"]').evaluate((e) => ({ img: e.querySelectorAll('img').length, right: e.querySelectorAll('[data-right]').length, h: Math.round(e.getBoundingClientRect().height) }));
    check('P-6 the picture row: its pictures, one right answer', pic.img >= 1 && pic.right === 1, pic);
    await shot(page, '3-picture-row-desktop');
    // each "Show them" = exactly its rows
    await page.locator('[data-bulk-cause] button').first().click();
    const some = await rowsOf(page);
    check('P-6 "Show them" shows the rows of that cause', some.length > 0 && some.length < 14, some);
    // the filters: the rows, and the memory
    await filter(page, 'duplicates').click();
    check('P-2 Duplicates: only those rows', (await page.locator('tr[data-row-index]').evaluateAll((l) => l.length > 0 && l.every((e) => !['problem', 'ready', 'unchecked'].includes(e.dataset.bulkRow)))), await rowsOf(page));
    await filter(page, 'problems').click();
    const bad = await rowsOf(page);
    check('P-2 Problems: only those rows', bad.length > 3 && (await page.locator('tr[data-row-index]:not([data-bulk-row="problem"])').count()) === 0, bad);
    const seen = [];
    for (let i = 0; i < bad.length + 1; i++) {
      await page.locator('[data-bulk-next]').click();
      await page.waitForTimeout(120);
      seen.push(
        await page.evaluate(() => {
          const r = document.querySelector('[data-flash]');
          const b = document.querySelector('[data-bulk-table]').getBoundingClientRect();
          const h = document.querySelector('[data-bulk-table] thead').getBoundingClientRect();
          const q = r.getBoundingClientRect();
          return [Number(r.dataset.rowIndex), q.top >= h.bottom - 1 && q.top < b.bottom];
        }),
      );
    }
    check('P-3 "Next problem": every row in order, then the first again; each is in view', eq(seen.map((x) => x[0]), [...bad, bad[0]]) && seen.every((x) => x[1]), seen.map((x) => x[0]));
    await page.waitForTimeout(2600);
    check('P-3 the highlight goes away', (await page.locator('[data-flash]').count()) === 0);
    await page.getByRole('button', { name: 'Edit CSV' }).click();
    const box = page.locator('textarea').filter({ visible: true }).first();
    const csv = await box.inputValue();
    await box.fill('');
    await box.fill(csv);
    await page.locator('[data-slots-next]').click();
    const again = page.getByRole('button', { name: 'Check the CSV' }).filter({ visible: true });
    if (await again.count()) await again.click();
    await page.locator('[data-bulk-table]').waitFor({ timeout: 15000 });
    await page.waitForTimeout(900);
    check('P-2 Edit CSV → paste again: the filter is still Problems', (await filter(page, 'problems').getAttribute('aria-pressed')) === 'true' && eq(await rowsOf(page), bad), await rowsOf(page));
    await ctx.close();
  }

  // ------------------------------------------------------------------------------------------------ P-9 IMPORTER-POLISH-B
  {
    const { ctx, page } = await open('bulk10', DESK);
    const cellOf = (i, n) => text(page, `tr[data-row-index="${i}"] td:nth-child(${n})`);
    await page.locator('[aria-controls="bi-csv-checks"]').click();
    const said = await text(page, '#bi-csv-checks');
    await page.locator('[aria-controls="bi-csv-checks"]').click();
    check('P-9 the optional columns are known', /19 columns/.test(await text(page, '[data-bulk-csv-bar]')) && !/Unknown columns/.test(said), said);
    check('P-9 right_pct decides the Difficulty column', /hard/i.test(await cellOf(3, 3)) && /easy/i.test(await cellOf(4, 3)), [await cellOf(3, 3), await cellOf(4, 3)]);
    check('P-9 a wrong shift has its short label', (await text(page, 'tr[data-row-index="11"] [data-bulk-status]')) === 'Wrong shift', await text(page, 'tr[data-row-index="11"] [data-bulk-status]'));
    await page.locator('tr[data-row-index="4"]').click({ position: { x: 300, y: 12 } });
    const facts = await text(page, '[data-bulk-facts]');
    check('P-9 the open row: past paper, right answers, time-sensitive', facts === 'Language: English · PYQ · SSC CGL 2026 · 22 Oct · Shift 2 · 71% answered right, so easy · Time-sensitive: not used in mock tests, practice or Daily 10Q', facts); // STEP3-ALIGN-PAGES-P9-DRIFT (owner, 27 Dec 2026): the language comes first in rowFacts
    await page.locator('[data-bulk-facts]').scrollIntoViewIfNeeded();
    await shot(page, '11-past-paper-row-desktop');
    await page.locator('tr[data-row-index="3"]').click({ position: { x: 300, y: 12 } });
    const ed = page.locator('[data-bulk-editor]');
    const level = ed.locator('select').first();
    check('P-9 the row editor: the difficulty is shown, not edited', (await level.isDisabled()) && (await level.inputValue()) === 'hard' && /set by % answered right/.test(await ed.innerText()), await level.inputValue());
    await ed.locator('textarea').fill(LONG);
    await page.locator('[data-bulk-save-row]').scrollIntoViewIfNeeded();
    await shot(page, '12-right-pct-editor-desktop');
    await page.locator('[data-bulk-save-row]').click();
    await page.waitForTimeout(1100);
    check('P-9 the fixed row is ready', /ready/i.test(await text(page, 'tr[data-row-index="3"] [data-bulk-status]')));
    await page.locator('[data-bulk-copy-fixed]').click();
    await page.waitForTimeout(200);
    const csv = await page.evaluate(() => navigator.clipboard.readText());
    check('P-9 the copied CSV keeps the optional columns', csv.includes(LONG) && /time_sensitive/.test(csv.split('\n')[0]) && csv.includes('22.3') && csv.split('22 Oct 2026').length === 3);
    const ai = page.locator('[data-bulk-ai-mark] input');
    check('P-9 the AI switch is in the import bar, on at first, and can be switched off', (await ai.isVisible()) && (await ai.isChecked()) && (await ai.uncheck().then(() => ai.isChecked())) === false && (await scroll(page)).page === 0);
    await ctx.close();
  }

  // ------------------------------------------------------------------------------------------------ P-4 a row fixed in place
  {
    const { ctx, page } = await open('bulk9', DESK);
    await shot(page, '4-one-bad-desktop');
    check('P-4 before: 38 will import, 1 skipped with its cause', /38 will import · 1 skipped \(no explanation\) See it/.test(await text(page, '[data-bulk-import-bar]')), await text(page, '[data-bulk-import-bar]'));
    const btn = page.locator('[data-bulk-import-bar] button', { hasText: /^Import/ });
    check('P-4 the button: "Import 38 as drafts"', /^Import 38 as drafts$/.test((await btn.innerText()).trim()) && (await btn.isEnabled()), await btn.innerText());
    await page.locator('[data-bulk-next]').click();
    await page.locator('tr[data-row-index="4"]').click({ position: { x: 300, y: 12 } });
    const ed = page.locator('[data-bulk-editor]');
    await ed.waitFor();
    await page.waitForTimeout(200);
    await shot(page, '5-row-open-desktop');
    check('P-4 the open row: still one scroller', (await scroll(page)).page === 0, await scroll(page));
    const save = async (t) => {
      await ed.locator('textarea').fill(t);
      await page.locator('[data-bulk-save-row]').click();
      await page.waitForTimeout(1100);
    };
    const status = () => text(page, 'tr[data-row-index="4"] [data-bulk-status]');
    await save('Ten chars.');
    check('P-4 10 characters: "Explanation too short" (IMPORTER-MESSAGES)', (await status()) === 'Explanation too short' && /38 will import/.test(await text(page, '[data-bulk-import-bar]')), await status());
    await save('<img src=x onerror="window.__pwned=1"> is a long enough explanation of this answer.');
    const h = await page.evaluate(() => ({ ran: window.__pwned !== undefined, img: document.querySelectorAll('img[src="x"]').length }));
    check('P-4 HTML in the explanation: text, and refused', !h.ran && h.img === 0 && (await status()) === 'HTML in the text', { ...h, status: await status() });
    await save(LONG);
    const bar = await text(page, '[data-bulk-import-bar]');
    check('P-4 a good explanation: the row is ready after the check', /ready/i.test(await status()) && /39 will import/.test(bar) && (await page.locator('[data-bulk-saved="ready"]').count()) === 1, bar);
    await shot(page, '6-row-fixed-desktop');
    await page.locator('[data-bulk-copy-fixed]').click();
    await page.waitForTimeout(200);
    const copied = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
    check('P-4 "Copy fixed CSV": the whole CSV with the fixed row', copied.includes(LONG) && copied.trim().split(/\n(?=")/).length >= 39 && !/__pwned|Ten chars/.test(copied), `${copied.length} characters`);
    // P-5 start over, step 3
    await page.locator('[data-start-over]').filter({ visible: true }).click();
    check('P-5 step 3: it asks, the rows are still there', /Start over\?.*are cleared from this page/.test(await text(page, '[role="group"]:has-text("Start over?")')) && (await rowsOf(page)).length === 39);
    await shot(page, '7-start-over-desktop');
    await page.getByRole('button', { name: 'Keep' }).click();
    await page.waitForTimeout(150);
    check('P-5 Keep: nothing is cleared, the keyboard is back on the button', (await rowsOf(page)).length === 39 && (await page.evaluate(() => document.activeElement?.hasAttribute('data-start-over'))));
    await page.locator('[data-start-over]').filter({ visible: true }).click();
    await page.getByRole('button', { name: 'Yes, clear it' }).click();
    await page.waitForTimeout(300);
    check('P-5 Yes: it is cleared', (await page.locator('tr[data-row-index]').count()) === 0);
    await ctx.close();
  }
  {
    const { ctx, page } = await open('bulk5', DESK);
    // the box itself always stays: what counts is its CSV and the rows with picture places
    const held = async () => [await page.locator('[data-slots-row]').filter({ visible: true }).count(), (await page.locator('[data-image-slots] textarea').first().inputValue()).length];
    const before = await held();
    const btn = page.locator('[data-start-over]').filter({ visible: true }).first();
    await btn.click();
    check('P-5 step 2: it asks, the pictures are still there', (await page.getByRole('button', { name: 'Yes, clear it' }).filter({ visible: true }).count()) === 1 && before[0] > 0 && before[1] > 500 && eq(await held(), before), before);
    await shot(page, '8-start-over-step2-desktop');
    await page.keyboard.press('Escape');
    check('P-5 step 2: Escape keeps everything', eq(await held(), before) && (await page.locator('[data-start-over]').filter({ visible: true }).count()) === 1);
    await page.locator('[data-start-over]').filter({ visible: true }).first().click();
    await page.getByRole('button', { name: 'Yes, clear it' }).filter({ visible: true }).click();
    await page.waitForTimeout(300);
    check('P-5 step 2: Yes clears it', eq(await held(), [0, 0]), await held());
    await ctx.close();
  }

  // ------------------------------------------------------------------------------------------------ P-7 low window, phone
  for (const [name, vp] of [['1600×600', { width: 1600, height: 600 }], ['390×844', PHONE]]) {
    for (const screen of ['bulk8', 'bulk9', 'bulk10']) {
      const { ctx, page } = await open(screen, vp);
      const s = await scroll(page);
      check(`P-7 ${name} ${screen}: the page scrolls, not sideways`, s.page > 300 && s.wide <= 0, s);
      const inView = await page.locator('[data-bulk-import-bar]').evaluate((e) => ({ top: Math.round(e.getBoundingClientRect().top), below: Math.round(innerHeight - e.getBoundingClientRect().bottom), height: Math.round(e.getBoundingClientRect().height) }));
      check(`P-7 ${name} ${screen}: the import bar stays at the bottom of the screen, no gap below it, small`, inView.top >= 0 && Math.abs(inView.below) <= 1 && inView.height <= vp.height / 4, inView);
      if (vp === PHONE) {
        const small = await page.locator('[data-bulk-check] button:visible, [data-bulk-csv-bar] button:visible').evaluateAll((l) => l.filter((e) => /rounded/.test(e.className) && e.getBoundingClientRect().height < 40).map((e) => e.innerText));
        check(`P-7 ${name} ${screen}: the buttons are big enough to tap`, small.length === 0, small);
        check(`P-9 ${name} ${screen}: the AI switch is there`, await page.locator('[data-bulk-ai-mark] input').isVisible());
        await shot(page, `9-${screen}-phone`);
      } else if (screen === 'bulk8') await shot(page, '10-low-window');
      if (vp === PHONE && screen === 'bulk9') {
        await page.locator('[data-bulk-next]').click();
        await page.waitForTimeout(300);
        await page.locator('tr[data-row-index="4"]').click({ position: { x: 60, y: 12 } });
        await page.waitForTimeout(300);
        await shot(page, '9-bulk9-row-open-phone');
        check(`P-7 ${name}: the open row fits`, (await scroll(page)).wide <= 0, await scroll(page));
      }
      await ctx.close();
    }
  }
  for (const vp of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    const { ctx, page } = await open('bulk10', vp);
    const s = await scroll(page);
    check(`P-7 ${vp.width}×${vp.height}: only the list scrolls`, s.page === 0 && s.wide <= 0, s);
    await ctx.close();
  }
  check('P-8 nothing left the machine, nothing was sent to the server', external === 0 && posts === 0, `${external} outside requests, ${posts} posts`);
  await browser.close();
  console.log(`\nSTEP3-ALIGN pages: ${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(`FAIL  ${e.stack || e.message}`);
  process.exit(1);
});
