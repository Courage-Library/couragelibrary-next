/**
 * UNDERLINE-RENDER — page checks of the REAL exam console and result page with made-up questions (?underline=1), in Chrome.
 * Local fixture build only:  EXAM_UX_FIXTURE=1 npx next build && EXAM_UX_FIXTURE=1 npx next start -p 3107
 * No sign-in, no database; every /api/assessment/* call is answered here and nothing leaves the machine.
 *
 *   P-1 console: question and options underlined, no raw mark; P-2 a mark without its pair as typed; P-3 HTML stays text
 *   P-4 result: the open card (question, options, explanation) and the one-line rows; P-5 no sideways scroll
 * Run: node scripts/live/test_underline_render_pages.cjs [http://localhost:3107] [--shots]
 */
const fs = require('fs');
const path = require('path');

const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3107').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
const SHOTS = process.argv.includes('--shots');
const SHOT_DIR = path.join(__dirname, '..', '..', 'docs', 'design', 'screens', 'underline-render');
const VIEWPORTS = [
  { name: 'desktop', width: 1366, height: 768 },
  { name: 'phone', width: 390, height: 844 },
];
let fails = 0;
let passes = 0;
const check = (name, ok, info) => {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`);
};
const isLocal = (u) => /^(data|blob):/.test(u) || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(u).hostname);

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  if (SHOTS) fs.mkdirSync(SHOT_DIR, { recursive: true });
  const shot = async (page, name) => {
    if (SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, `${name}.jpg`), type: 'jpeg', quality: 80 });
  };
  /** the words the browser really draws with an underline, inside `root` */
  const lines = (page, root) =>
    page.locator(root).evaluateAll((els) =>
      els.filter((e) => e.getClientRects().length > 0).flatMap((e) => [...e.querySelectorAll('u')].filter((u) => u.getClientRects().length > 0 && getComputedStyle(u).textDecorationLine.includes('underline')).map((u) => u.textContent)),
    );
  const seen = (page) => page.evaluate(() => document.body.innerText);
  const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const hit = (page) => page.evaluate(() => ({ ran: window.__pwned !== undefined, img: document.querySelectorAll('img[src="x"]').length }));

  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.width < 768, hasTouch: vp.width < 768, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    let external = 0;
    // ---- the exam console
    const page = await ctx.newPage();
    page.on('request', (r) => { if (!isLocal(r.url())) external++; });
    await page.route('**/api/assessment/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }));
    const r1 = await page.goto(`${BASE}/dev/exam-fixture?underline=1`, { waitUntil: 'load', timeout: 120000 });
    if (!r1 || r1.status() !== 200) throw new Error(`fixture answered ${r1 && r1.status()} — build and start with EXAM_UX_FIXTURE=1`);
    await page.getByRole('button', { name: /Begin Test/ }).click();
    await page.locator('[data-exam-layout="v1"]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(400);
    const words = await lines(page, 'body');
    check(`P-1 ${vp.name}: console, question and options underlined`, JSON.stringify(words) === JSON.stringify(['candid', 'Proud', 'frank']), words.join(', '));
    check(`P-1 ${vp.name}: console, no raw mark`, !/\[\[\/?u/.test(await seen(page)));
    check(`P-5 ${vp.name}: console, no sideways scroll`, (await sideways(page)) <= 0);
    await shot(page, `console-${vp.name}`);
    const next = async () => {
      await page.getByRole('button', { name: /^(Save & )?Next/i }).filter({ visible: true }).first().click();
      await page.waitForTimeout(400);
    };
    await next();
    const t2 = await seen(page);
    check(`P-2 ${vp.name}: a mark without its pair as typed`, t2.includes('the [[u]]candid reply.') && t2.includes('One [[u]]two') && t2.includes('Three [[/u]] four') && (await lines(page, 'body')).length === 0);
    await next();
    const t3 = await seen(page);
    const h = await hit(page);
    check(`P-3 ${vp.name}: <script> and <img onerror> are text`, !h.ran && h.img === 0 && t3.includes('<script>window.__pwned = 1</script>') && t3.includes("<img src=x onerror='window.__pwned = 1'>"), JSON.stringify(h));
    await page.close();

    // ---- the result page
    const res = await ctx.newPage();
    res.on('request', (r) => { if (!isLocal(r.url())) external++; });
    const r2 = await res.goto(`${BASE}/dev/result-fixture?underline=1`, { waitUntil: 'load', timeout: 120000 });
    if (!r2 || r2.status() !== 200) throw new Error(`result fixture answered ${r2 && r2.status()}`);
    await res.waitForTimeout(500);
    const toggle = res.locator('[data-review-row]').filter({ hasText: 'The judge gave a' });
    if ((await toggle.count()) > 0) {
      const row = await lines(res, '[data-review-row]');
      check(`P-4 ${vp.name}: result, the one-line row`, row.includes('candid'), row.join(', '));
      await toggle.first().click();
      await res.waitForTimeout(300);
    }
    const card = res.locator('[data-review-list] > li').filter({ hasText: 'The judge gave a' }).first();
    await card.evaluate((e) => window.scrollTo({ top: e.getBoundingClientRect().top + window.scrollY - 150, behavior: 'instant' }));
    await res.waitForTimeout(400);
    const open = await card.evaluate((e) => [...e.querySelectorAll('u')].filter((u) => getComputedStyle(u).textDecorationLine.includes('underline')).map((u) => u.textContent));
    check(`P-4 ${vp.name}: result, question, options and explanation underlined`, JSON.stringify(open) === JSON.stringify(['candid', 'Proud', 'frank', 'Candid']), open.join(', '));
    check(`P-4 ${vp.name}: result, no raw mark in the card`, !/\[\[/.test(await card.innerText()));
    const hr = await hit(res);
    check(`P-3 ${vp.name}: result, HTML stays text`, !hr.ran && hr.img === 0, JSON.stringify(hr));
    check(`P-5 ${vp.name}: result, no sideways scroll`, (await sideways(res)) <= 0);
    await shot(res, `result-${vp.name}`);
    check(`P-6 ${vp.name}: nothing left the machine`, external === 0, `${external} requests`);
    await ctx.close();
  }
  await browser.close();
  console.log(`\nUNDERLINE-RENDER pages: ${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(`FAIL  ${e.message}`);
  process.exit(1);
});
