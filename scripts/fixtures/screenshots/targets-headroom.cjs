/**
 * ROUTE-HEADROOM-1 screenshot targets (owner brief 2 Jan 2027): the two routes whose first-load JS this lane trims, before /
 * after, phone 360 and desktop 1440. The shots must be pixel-identical: the lane moves code between server and browser
 * and must not change what is drawn.
 *   /exams/[slug]           add-exam button + medium filter (E1: the pill classes come from the server)
 *   /learn, /hi/learn/[...] the lesson icons (L1: drawn on the server) and the lesson islands (L2: actions as props):
 *                           reading with a quick check, the lesson end (completed), a Hindi lesson, the resume view,
 *                           the signed-out view
 * Fake Supabase only (127.0.0.1, throwaway key, made-up student, invented text); production flags (coins off).
 * Run (heavy, outside the repo):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before --build --phone 360 --data headroom --targets targets-headroom.cjs --project <main tree> --out <dir>
 *   node scripts/fixtures/screenshots/run-screens.cjs --label after --build --phone 360 --data headroom --targets targets-headroom.cjs --out <dir>
 *   node scripts/fixtures/screenshots/compare-screens.cjs <dir>/before <dir>/after
 * The one step only presses a filter button (client state); nothing is written.
 */
'use strict';

const PROD_ENV = {
  AGE_GATE_ENABLED: 'true',
  ONBOARDING_ENABLED: 'true',
  PRACTICE_ENABLED: 'true',
  PROFILES_ENABLED: 'true',
  MEMORY_LOCK_ENABLED: 'true',
  SUPPORT_TICKETS_ENABLED: 'true',
  PAYMENTS_ENABLED: 'false',
  PRO_ENABLED: 'false',
  // the heap the CI server-checks build step uses (CI-HYGIENE-2 D3)
  NODE_OPTIONS: '--max-old-space-size=4096',
};

// the medium filter after a click: "Hindi medium" pressed (client state only)
const pickHindi = async (page) => {
  const b = page.locator('[data-mock-medium-filter] button').nth(2);
  if (await b.count()) {
    await b.click();
    await page.waitForTimeout(300);
  }
};

const s = (name, path, extra = {}) => ({ name, path, signedIn: true, ...extra });
const C = '?course=ssc-cgl';

module.exports = {
  env: PROD_ENV,
  pages: [
    s('exam-add', '/exams/ssc-chsl'),
    s('exam-add-hindi-filter', '/exams/ssc-chsl', { steps: pickHindi }),
    s('exam-following', '/exams/ssc-cgl'),
    { name: 'exam-visitor', path: '/exams/ssc-cgl' },
    s('lesson-reading', `/learn/quantitative-aptitude/time-and-work${C}`),
    s('lesson-reading-top', `/learn/quantitative-aptitude/time-and-work${C}`, { viewportOnly: true }),
    s('lesson-done', `/learn/quantitative-aptitude/profit-and-loss${C}`),
    s('lesson-hindi', `/hi/learn/quantitative-aptitude/profit-and-loss${C}`),
    s('lesson-resume', '/learn/quantitative-aptitude/percentage'),
    { name: 'lesson-visitor', path: '/learn/quantitative-aptitude/time-and-work' },
  ],
};
