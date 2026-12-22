/**
 * RBAC-RB follow-up screenshot targets (owner 23 Dec 2026): the admin sidebar with "Settings" as a group of direct items
 * (no settings tab row). Desktop 1440 × 900 (a laptop screen: the compact rows apply) and phone 390 × 844 each:
 *   nav-owner-team      the REAL /admin/team page as the fake OWNER (fake Supabase, data/owner-team.cjs): full sidebar,
 *                       Team & roles current; on the phone the drawer is opened
 *   nav-owner-rail      the sidebar fixture as the Owner, collapsed icon rail (?w=narrow), Team & roles current
 *   nav-owner-system    the sidebar fixture as the Owner on System (no tab row above the page)
 *   nav-owner-tall      as nav-owner-system on a 1440 × 1200 screen: the 40 px rows of design 153 (desktop only)
 *   nav-admin           the sidebar fixture as the Admin preset: owner-only items hidden
 *   nav-staff           the sidebar fixture as the Staff preset: Settings = Security (MFA) only
 * Run: node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data owner-team --targets targets-nav.cjs --out <dir outside the repo>
 * Steps only open the phone drawer; nothing is written.
 */
'use strict';

const drawer = async (page, vp) => {
  if (vp !== 'phone') return;
  await page.locator('button[aria-label="Open admin menu"]').first().click();
  await page.waitForTimeout(400);
};
const tall = async (page, vp) => {
  if (vp === 'desktop') {
    await page.setViewportSize({ width: 1440, height: 1200 });
    await page.waitForTimeout(400);
  }
};
const FX = '/dev/admin-sidebar-fixture';

module.exports = {
  env: {},
  pages: [
    { name: 'nav-owner-team', path: '/admin/team', signedIn: true, steps: drawer },
    { name: 'nav-owner-rail', path: `${FX}?role=owner&w=narrow&path=/admin/team`, steps: drawer },
    { name: 'nav-owner-system', path: `${FX}?role=owner&w=full&path=/admin/system`, steps: drawer },
    { name: 'nav-owner-tall', path: `${FX}?role=owner&w=full&path=/admin/system`, steps: tall },
    { name: 'nav-admin', path: `${FX}?role=admin&w=full&path=/admin/prompts`, steps: drawer },
    { name: 'nav-staff', path: `${FX}?role=staff&w=full&path=/admin/mfa`, steps: drawer },
  ],
};
