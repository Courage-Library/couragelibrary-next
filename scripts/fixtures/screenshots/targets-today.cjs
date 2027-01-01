/**
 * UI-1 TODAY screenshot targets (owner brief 1 Jan 2027): before / after at phone 360 and desktop 1440 (run with
 * --phone 360). Fake Supabase only (127.0.0.1, throwaway key, made-up student — data/today.cjs); production flags.
 *   - Today in four states: normal, new student, no exam, failed section (the plan read fails)
 *   - the avatar drawer open on Today (/dashboard) and on Mistake Vault (/mistakes) — the screen as the student sees it;
 *     the drawer's facts load when it opens (the lazy chunk + GET /api/student/drawer-facts), so the shot waits for them
 * Run (heavy, outside the repo):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label after --build --phone 360 --data today --targets targets-today.cjs --out <dir>
 * Steps only open the drawer; nothing is written (the fake ignores writes anyway).
 */
'use strict';
const fixture = require('../fake-supabase/data/today.cjs');

const PROD_ENV = {
  AGE_GATE_ENABLED: 'true',
  ONBOARDING_ENABLED: 'true',
  PRACTICE_ENABLED: 'true',
  PROFILES_ENABLED: 'true',
  MEMORY_LOCK_ENABLED: 'true',
  SUPPORT_TICKETS_ENABLED: 'true',
  PAYMENTS_ENABLED: 'false',
  PRO_ENABLED: 'false',
};

const state = (s) => async () => fixture.setTodayState(s);
const today = (s) => ({ name: `today-${s}`, path: '/dashboard', signedIn: true, setup: state(s) });
const openDrawer = async (page) => {
  await page.locator('[data-account-toggle]').first().click();
  // the facts arrive after the open (lazy chunk + one GET); wait for that answer, then let the spots settle
  await page.waitForResponse((r) => r.url().includes('/api/student/drawer-facts'), { timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(600);
};
const drawer = (name, path) => ({ name, path, signedIn: true, setup: state('normal'), steps: openDrawer, viewportOnly: true });

module.exports = {
  env: PROD_ENV,
  pages: [...fixture.STATES.map(today), drawer('drawer-today', '/dashboard'), drawer('drawer-vault', '/mistakes')],
};
