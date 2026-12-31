/**
 * UI-0 FOUNDATION screenshot targets (owner brief 31 Dec 2026): every student route, before / after, phone 360 and
 * desktop 1440 (run with --phone 360). Fake Supabase only (127.0.0.1, throwaway key, made-up student); production flags.
 *   default set  data/student.cjs     — the shell around every student page, the avatar sheet open on the phone, the
 *                                        lesson page (reading mode) and the mock hub signed in and signed out
 *   --set rules  data/mock-rules.cjs  — the focus routes (practice / drill sessions) and the mock pages with real rows
 * Run (heavy, outside the repo):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before --build --phone 360 --data student --targets targets-foundation.cjs --out <dir>
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before --phone 360 --data mock-rules --targets targets-foundation.cjs --set rules --out <dir>
 * Steps only open the avatar sheet; nothing is written (the fake ignores writes anyway).
 */
'use strict';
const rules = require('../fake-supabase/data/mock-rules.cjs');

const ID = rules().ids;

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

// the phone avatar sheet (Current Affairs + Mistake Vault live there on phones); desktop keeps the plain page
const sheet = async (page, vp) => {
  if (vp !== 'phone') return;
  await page.locator('[data-account-toggle]').first().click();
  await page.waitForTimeout(400);
};

const s = (name, path, extra = {}) => ({ name, path, signedIn: true, ...extra });

module.exports = {
  env: PROD_ENV,
  pages: [
    s('ui0-dashboard', '/dashboard'),
    s('ui0-dashboard-sheet', '/dashboard', { steps: sheet }),
    s('ui0-plan', '/plan'),
    s('ui0-exam-page', '/exams/ssc-cgl'),
    s('ui0-learn', '/learn'),
    s('ui0-lesson', '/learn/quantitative-aptitude/percentage'),
    s('ui0-practice', '/practice'),
    s('ui0-mocks', '/mock-tests'),
    { name: 'ui0-mocks-visitor', path: '/mock-tests' },
    s('ui0-mistakes', '/mistakes'),
    s('ui0-memory-lock', '/memory-lock'),
    s('ui0-current-affairs', '/current-affairs'),
    s('ui0-profile', '/profile'),
    s('ui0-settings', '/settings'),
    s('ui0-notifications', '/notifications'),
    s('ui0-help', '/help'),
    s('ui0-wallet', '/wallet'),
    s('ui0-not-found', '/no-such-page'),
  ],
  sets: {
    rules: {
      env: PROD_ENV,
      pages: [
        s('ui0r-mocks', '/mock-tests'),
        s('ui0r-mock-instructions', `/mock-tests/${ID.M_SERIES1}`),
        s('ui0r-mock-result', `/mock-tests/${ID.A1}/result`),
        s('ui0r-practice-session', `/practice/session?topic=${ID.TOPIC_TEST}&exam=${ID.EXAM_SLUG}&n=10`),
        s('ui0r-drill', '/mistakes/drill'),
        s('ui0r-memory-lock-session', '/memory-lock/session'),
      ],
    },
  },
};
