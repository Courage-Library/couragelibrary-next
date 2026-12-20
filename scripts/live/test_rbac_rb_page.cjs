#!/usr/bin/env node
/**
 * RBAC-RB-PAGE-LIVE — Settings › Team & roles (/admin/team) against a LOCAL production build, read-only (nothing is
 * written; no action is called). /admin/team needs roles.manage, an OWNER-ONLY permission: the admin layout answers
 * every other account with the site 404 before the page runs, and the page's own guard does the same. There is no QA
 * Owner and the Owner never signs in from automation, so the Owner checks the signed-in view.
 *   T-1 the QA admin (Admin preset = every non-owner-only key) → 404: no team page, members table, roles list, add
 *       button, masked address or activity; no error boundary / client exception
 *   T-2 the QA staff (Staff preset) → 404, the same markers absent
 *   T-3 the QA student → not the team page (refused / redirected), markers absent
 *   T-4 anonymous → not the team page (sign-in redirect or 404), markers absent
 * Runs in the CI live dispatch only (lanes never sign in live). Usage: node scripts/live/test_rbac_rb_page.cjs [http://localhost:3100]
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
// any of these on a refused answer means the page (or its data) rendered
const TEAM_MARKERS = /data-team-page=""|data-team-members=""|data-team-roles=""|data-team-add=""|data-team-activity=""|data-team-email=""|\u2022\u2022\u2022\u2022@/;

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
      const finalPath = new URL(page.url()).pathname;
      await page.close();
      return { status: resp ? resp.status() : 0, finalPath, html, errors };
    };
    const marker = (r) => (r.html.match(TEAM_MARKERS) || [''])[0].replace(/\u2022/g, '*').slice(0, 24);
    for (const [n, who, label] of [['T-1', 'qa-admin@courage-library.test', 'QA admin (Admin preset)'], ['T-2', 'qa-staff@courage-library.test', 'QA staff (Staff preset)']]) {
      const ctx = await browser.newContext();
      await qaBrowserLogin(ctx, who, BASE);
      // RBAC-RB: owner-only page (roles.manage) — every preset is refused; the owner checks the signed-in view
      const r = await open(ctx, `${BASE}/admin/team`);
      const r2 = await open(ctx, `${BASE}/admin/team?tab=roles`);
      chk(`${n} /admin/team (roles.manage, owner-only) as the ${label} → 404 (also ?tab=roles): no team page, table, roles, add button, address or activity; no error`,
        r.status === 404 && r2.status === 404 && !TEAM_MARKERS.test(r.html) && !TEAM_MARKERS.test(r2.html) && !ERROR_BOUNDARY.test(r.html) && r.errors.length === 0,
        `${r.status}/${r2.status} ${marker(r)}${marker(r2)} ${r.errors.join(' | ')}`);
      await ctx.close();
    }
    const stu = await browser.newContext();
    await qaBrowserLogin(stu, 'qa-student@courage-library.test', BASE);
    const s = await open(stu, `${BASE}/admin/team`);
    chk('T-3 /admin/team as the QA student → not the team page', !TEAM_MARKERS.test(s.html) && s.finalPath !== '/admin/team' || (s.status === 404 && !TEAM_MARKERS.test(s.html)), `${s.status} ${s.finalPath} ${marker(s)}`);
    await stu.close();
    const anon = await browser.newContext();
    const a = await open(anon, `${BASE}/admin/team`);
    chk('T-4 /admin/team anonymous → sign-in or 404, not the team page', !TEAM_MARKERS.test(a.html) && (a.status === 404 || a.finalPath !== '/admin/team'), `${a.status} ${a.finalPath} ${marker(a)}`);
    await anon.close();
  } catch (e) {
    chk('T-x the page check ran to the end', false, e && e.message ? e.message : e);
  } finally {
    await browser.close().catch(() => {});
  }
  console.log(`RBAC-RB-PAGE-LIVE: ${ok ? 'ALL PASS' : 'FAILURES'}`);
  process.exit(ok ? 0 : 1);
})();
