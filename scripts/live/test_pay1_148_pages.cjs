#!/usr/bin/env node
/**
 * PAY-1 148 — the admin screens the cleanup touched, signed in as the QA admin against a LOCAL production build:
 *   P-1 /admin/payments/premium (payments.view) and /admin/students/library-pro (pro.grant) → 404 (the site not-found,
 *       not 200), no error boundary. RBAC-FIX R-A: both are owner-only pages; the QA admin (Admin preset = every
 *       non-owner-only key) is refused by the admin layout (ROUTE_PERMISSIONS in lib/admin/nav.ts). There is no QA owner
 *       and the owner never signs in from automation, so the owner checks the signed-in view of both pages.
 *   P-2 neither refused page renders its own content (premium: no candidate search, no retired quota report;
 *       library-pro: no page root, no member search, no give panel)
 *   P-3 /admin/coverage (system.view, held by the Admin preset) → 200, renders
 *   P-4 one exam's launch screen → 200, no access-mode control, at most one launch / pause primary
 *   P-5 no client-side exception on any of the pages
 * Read-only: nothing is clicked that writes.
 * Usage: node scripts/live/test_pay1_148_pages.cjs [http://localhost:3100]
 */
require('../db/safe-net.cjs'); // SAFE-NET
const { qaBrowserLogin } = require('./qa-session.cjs');

const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3100').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
const ERROR_BOUNDARY = /Something went wrong|Application error: a (client|server)-side exception/i;
let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${info ? ' — ' + String(info).slice(0, 300) : ''}`);
};

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const ctx = await browser.newContext();
    await qaBrowserLogin(ctx, 'qa-admin@courage-library.test', BASE);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));
    const visit = async (p) => {
      const r = await page.goto(BASE + p, { waitUntil: 'load' });
      const html = await page.content();
      return { status: r ? r.status() : 0, html, boundary: ERROR_BOUNDARY.test(html) };
    };
    // RBAC-FIX R-A: owner-only pages (payments.view, pro.grant) — the QA admin (Admin preset) is refused; the owner checks the signed-in view
    const OWNER_ONLY = [
      ['/admin/payments/premium', 'payments.view', /Search candidate by email or User ID|Real-time Quota Breakdown/i],
      ['/admin/students/library-pro', 'pro.grant', /data-library-pro-page=""|data-member-search=""|data-give-panel=""/],
    ];
    for (const [p, key, own] of OWNER_ONLY) {
      const v = await visit(p);
      chk(`P-1 ${p} (${key}, owner-only) as the QA admin → 404, no error boundary`, v.status === 404 && !v.boundary, `${v.status}${v.boundary ? ' error-boundary' : ''}`);
      chk(`P-2 ${p}: none of the page's own content is rendered`, !own.test(v.html), (v.html.match(own) || [''])[0]);
    }
    const cov = await visit('/admin/coverage');
    chk('P-3 /admin/coverage → 200, renders', cov.status === 200 && !cov.boundary, String(cov.status));
    // ADMIN-UX-4 (13 Dec 2026): the exam chips became the shared exam picker (a popover once hydrated); the page root
    // names the exam it shows — open that one by its ?exam= link
    const examId = await page.locator('[data-admin-coverage][data-coverage-exam]').first().getAttribute('data-coverage-exam').catch(() => null);
    const href = examId ? `/admin/coverage?exam=${examId}` : null;
    if (!href) chk('P-4 /admin/coverage?exam=… (the page names its exam)', false, 'no data-coverage-exam');
    else {
      const one = await visit(href);
      const primaries = await page.locator('[data-course-launch]').count();
      chk('P-4 the launch screen for one exam → 200, renders; no access-mode control; at most one launch / pause primary',
        one.status === 200 && !one.boundary && !/name="access-mode"|FREE_N|Change access/.test(one.html) && primaries <= 1, `${one.status} primaries ${primaries}`);
    }
    chk('P-5 no client-side exception on any of the pages', errors.length === 0, errors.join(' | '));
    await ctx.close();
  } catch (e) {
    chk('P-x the check ran to the end', false, e && e.message ? e.message : e);
  } finally {
    await browser.close().catch(() => {});
  }
  console.log(`PAY-1 148 pages: ${ok ? 'ALL PASS' : 'FAILURES'}`);
  process.exit(ok ? 0 : 1);
})();
