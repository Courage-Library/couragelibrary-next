/**
 * SIGNED-IN-DEVICES screenshot targets (owner 26 Dec 2026: "Screenshots of the Devices card + signed-out device before
 * release"). The REAL /settings/account page as the fake student (fake Supabase, data/student.cjs: 7 made-up sessions,
 * 127.0.0.1 only) and the REAL sign-in page with the device notice. Steps open "Show N more" and the confirm popup and
 * press one device's "Sign out" (the fake keeps no write: the row goes on the page only); nothing else is pressed.
 * Run: node scripts/fixtures/screenshots/run-screens.cjs --label after --build --targets targets-devices.cjs --out <dir outside the repo>
 */
'use strict';

const PROD_ENV = { AGE_GATE_ENABLED: 'true', ONBOARDING_ENABLED: 'true', PRACTICE_ENABLED: 'true', PROFILES_ENABLED: 'true', MEMORY_LOCK_ENABLED: 'true', SUPPORT_TICKETS_ENABLED: 'true', PAYMENTS_ENABLED: 'false', PRO_ENABLED: 'false' };
const wait = (page, ms = 450) => page.waitForTimeout(ms);
const click = async (page, sel) => { await page.locator(sel).first().click(); await wait(page); };
const t = (name, p, actions = async () => {}, signedIn = true) => ({ name, path: p, signedIn, steps: async (page) => { await wait(page, 600); await actions(page); } });

module.exports = {
  env: PROD_ENV,
  pages: [
    t('devices-card', '/settings/account', (page) => page.locator('#acc-devices').scrollIntoViewIfNeeded()),
    t('devices-show-more', '/settings/account', (page) => click(page, '[data-row="show-more"]')),
    t('devices-popup-others', '/settings/account', (page) => click(page, '[data-row="sign-out-others"]')),
    t('devices-popup-all', '/settings/account', (page) => click(page, '[data-row="sign-out-all"]')),
    t('devices-signed-out-one', '/settings/account', async (page) => { await click(page, '[data-device-signout]'); await wait(page, 1500); }),
    t('device-signed-out-notice', '/auth/login?m=device-signed-out&next=%2Fsettings%2Faccount', async () => {}, false),
  ],
};
