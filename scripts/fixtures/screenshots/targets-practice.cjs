/**
 * UI-3 PRACTICE + RESULT + REVIEW screenshot targets (owner brief 1 Jan 2027): before / after at phone 360 and desktop
 * 1366. Fake Supabase only (127.0.0.1, throwaway key, made-up student); production flags. Nothing is written (the fake
 * ignores writes; the answer check is a fixed fixture rule, data/practice-result.cjs).
 *   default set    data/student.cjs          — the practice chooser, the mock hub signed in and signed out, the result
 *                                              fixture (/dev/result-fixture: no rank, a band, the review)
 *   --set session  data/practice-result.cjs  — a practice question (open / right / wrong / the summary), the drill, the
 *                                              mock result page of a real fixture attempt
 * Run (heavy, outside the repo; HEAVY-LOCK kind build):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before --build --phone 360 --desktop 1366 --data student --targets targets-practice.cjs --out <dir>
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before --phone 360 --desktop 1366 --data practice-result --targets targets-practice.cjs --set session --out <dir>
 * The steps choose options with the native radio inputs and press the buttons by their names, so the same steps drive the
 * old runner and the new player.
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

const NEXT = /^(Next question|See results|See your result)$/;

/** choose option i (0 = A) of the question on screen and check it */
async function answer(page, i) {
  await page.getByRole('radio').nth(i).check({ force: true });
  await page.getByRole('button', { name: /^Check answer$/ }).click();
  await page.getByRole('button', { name: NEXT }).first().waitFor({ timeout: 8000 });
  await page.waitForTimeout(300);
}

/** the whole set: A, B, A, A, B … then the summary */
async function wholeSet(page) {
  for (let k = 0; k < 30; k++) {
    if ((await page.getByRole('radio').count()) === 0) break;
    await answer(page, k % 3 === 1 ? 1 : 0);
    await page.getByRole('button', { name: NEXT }).first().click();
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(400);
}

/** a step that fails (e.g. a screen without that button) is reported and the shot is still taken as it stands */
const safe = (fn) => async (page, vp, info) => {
  try {
    await fn(page);
  } catch (e) {
    console.log(`  step of ${info && info.name}-${vp} stopped: ${String((e && e.message) || e).split('\n')[0]}`);
  }
};

const s = (name, path, extra = {}) => ({ name, path, signedIn: true, ...extra });
const SESSION = `/practice/session?topic=${ID.TOPIC_TEST}&exam=${ID.EXAM_SLUG}&n=10`;

module.exports = {
  env: PROD_ENV,
  pages: [
    s('ui3-practice-choose', '/practice'),
    s('ui3-mocks', '/mock-tests'),
    { name: 'ui3-mocks-visitor', path: '/mock-tests' },
    s('ui3-result-fixture', '/dev/result-fixture'),
    s('ui3-result-fixture-band', '/dev/result-fixture?standing=1'),
    s('ui3-result-fixture-first', '/dev/result-fixture?first=1'),
    s('ui3-result-fixture-review', '/dev/result-fixture?review=1&filter=wrong'),
  ],
  sets: {
    session: {
      env: PROD_ENV,
      pages: [
        s('ui3-practice-question', SESSION),
        s('ui3-practice-right', SESSION, { steps: safe((page) => answer(page, 0)) }),
        s('ui3-practice-wrong', SESSION, { steps: safe((page) => answer(page, 1)) }),
        s('ui3-practice-summary', SESSION, { steps: safe(wholeSet) }),
        s('ui3-drill', '/mistakes/drill'),
        s('ui3-mock-result', `/mock-tests/${ID.A1}/result`),
      ],
    },
  },
};
