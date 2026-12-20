#!/usr/bin/env node
/**
 * PAY-1 B6 — the refund pages against a LOCAL production build (read-only; no approval is recorded, nothing is refunded):
 *   RBAC-FIX R-A: /admin/payments is an owner-only page (payments.view); the QA admin (Admin preset = every
 *   non-owner-only key) is refused by the admin layout before the page runs, so the refund lookup never runs for a
 *   non-owner. There is no QA owner and the owner never signs in from automation, so the owner checks the signed-in view.
 *   P-1 /admin/payments as the QA admin → 404 (the site not-found, not 200): no "Refund check" root, no lookup form,
 *       no "Payments to refund" / "E-mails to check"; no error boundary / client exception
 *   P-2 /admin/payments?lookup=<a well-formed id that does not exist> as the QA admin → 404, the lookup did not run (no
 *       "No Pro payment found" answer, no refund-check markers)
 *   P-3 /admin/payments?lookup=<junk> as the QA admin → 404, no format hint, no refund-check markers, no error
 *   P-4 /billing as the QA student → 200, no error boundary / client exception
 *   P-5 /admin/payments as the QA student → not the admin page (redirect / refused)
 * Usage: node scripts/live/test_pay1_b6_pages.cjs [http://localhost:3100]
 */
require('../db/safe-net.cjs'); // SAFE-NET
const { qaBrowserLogin } = require('./qa-session.cjs');

const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3100').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${info ? ' — ' + String(info).slice(0, 300) : ''}`);
};
const ERROR_BOUNDARY = /Something went wrong|Application error: a (client|server)-side exception/i;

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const open = async (ctx, url) => {
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));
      const resp = await page.goto(url, { waitUntil: 'load', timeout: 60000 });
      const html = await page.content();
      await page.close();
      return { status: resp ? resp.status() : 0, url: resp ? resp.url() : '', html, errors };
    };
    const admin = await browser.newContext();
    await qaBrowserLogin(admin, 'qa-admin@courage-library.test', BASE);
    // RBAC-FIX R-A: owner-only page (payments.view) — the QA admin (Admin preset) is refused; the owner checks the signed-in view
    // (none of the refund-check markers may appear on the refused answer: the page and its lookup never ran)
    const REFUND_MARKERS = /data-refund-check=""|name="lookup"|No Pro payment found|Enter a Razorpay payment id/;
    const p1 = await open(admin, `${BASE}/admin/payments`);
    chk('P-1 /admin/payments (payments.view, owner-only) as the QA admin → 404: no refund check, no lookup form, no "Payments to refund" / "E-mails to check"; no error',
      p1.status === 404 && !REFUND_MARKERS.test(p1.html) && !/data-payments-to-refund=""/.test(p1.html) && !/data-email-issues=""/.test(p1.html)
      && !ERROR_BOUNDARY.test(p1.html) && p1.errors.length === 0, `${p1.status} ${(p1.html.match(REFUND_MARKERS) || [''])[0]} ${p1.errors.join(' | ')}`);
    // RBAC-FIX R-A: owner-only page (payments.view) — the QA admin (Admin preset) is refused; the owner checks the signed-in view
    const p2 = await open(admin, `${BASE}/admin/payments?lookup=pay_B6NOSUCH00001`);
    chk('P-2 a well-formed payment id as the QA admin → 404, the lookup did not run (no "No Pro payment found", no refund-check markers)',
      p2.status === 404 && !REFUND_MARKERS.test(p2.html) && !ERROR_BOUNDARY.test(p2.html) && p2.errors.length === 0, `${p2.status} ${(p2.html.match(REFUND_MARKERS) || [''])[0]}`);
    // RBAC-FIX R-A: owner-only page (payments.view) — the QA admin (Admin preset) is refused; the owner checks the signed-in view
    const p3 = await open(admin, `${BASE}/admin/payments?lookup=${encodeURIComponent("x'; select 1")}`);
    chk('P-3 junk in the lookup as the QA admin → 404, no format hint, no refund-check markers, no error',
      p3.status === 404 && !REFUND_MARKERS.test(p3.html) && !ERROR_BOUNDARY.test(p3.html) && p3.errors.length === 0, `${p3.status} ${(p3.html.match(REFUND_MARKERS) || [''])[0]}`);
    await admin.close();
    const stu = await browser.newContext();
    await qaBrowserLogin(stu, 'qa-student@courage-library.test', BASE);
    const p4 = await open(stu, `${BASE}/billing`);
    chk('P-4 /billing as the student → 200, no error', p4.status === 200 && !ERROR_BOUNDARY.test(p4.html) && p4.errors.length === 0, `${p4.status} ${p4.errors.join(' | ')}`);
    const p5 = await open(stu, `${BASE}/admin/payments`);
    chk('P-5 /admin/payments as the student → not the admin page', !/data-refund-check=""/.test(p5.html), `${p5.status} ${new URL(p5.url || BASE).pathname}`);
    await stu.close();
  } catch (e) {
    chk('P-x the page check ran to the end', false, e && e.message ? e.message : e);
  } finally {
    await browser.close().catch(() => {});
  }
  console.log(`PAY-1 B6 pages: ${ok ? 'ALL PASS' : 'FAILURES'}`);
  process.exit(ok ? 0 : 1);
})();
