/**
 * UI-4 LEARN screenshot targets (owner brief 1 Jan 2027): the Learn tab, a subject with coming-soon topics, the lesson
 * reading view, a read lesson (lesson end), a Hindi lesson and the signed-out views — before / after, phone 360 and
 * desktop 1440. Fake Supabase only (127.0.0.1, throwaway key, made-up student, invented lesson text); production flags
 * (coins off). Run (heavy, outside the repo):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before --build --phone 360 --data learn --targets targets-learn.cjs --project <base tree> --out <dir>
 *   node scripts/fixtures/screenshots/run-screens.cjs --label after --build --phone 360 --data learn --targets targets-learn.cjs --out <dir>
 * Steps only pick a subject (the old client pill switch); nothing is written.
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
  // the heap the CI server-checks build step uses (CI-HYGIENE-2 D3): the fixture build hit the default heap limit twice
  NODE_OPTIONS: '--max-old-space-size=4096',
};

// before UI-4 a subject is a client pill on /learn; after it is ?subject= (the pill does not exist then)
const pickSubject = (slug) => async (page) => {
  const pill = page.locator(`[data-learn-subject="${slug}"]`).first();
  if (await pill.count()) {
    await pill.click();
    await page.waitForTimeout(300);
  }
};

const s = (name, path, extra = {}) => ({ name, path, signedIn: true, ...extra });
const C = '?course=ssc-cgl';

module.exports = {
  env: PROD_ENV,
  pages: [
    s('learn-hub', '/learn'),
    s('learn-subject-quant', '/learn?exam=ssc-cgl&subject=quantitative-aptitude', { steps: pickSubject('quantitative-aptitude') }),
    s('learn-subject-soon', '/learn?exam=ssc-cgl&subject=general-awareness', { steps: pickSubject('general-awareness') }),
    s('learn-search', '/learn?q=work'),
    { name: 'learn-visitor', path: '/learn' },
    s('lesson-reading', `/learn/quantitative-aptitude/time-and-work${C}`),
    s('lesson-reading-top', `/learn/quantitative-aptitude/time-and-work${C}`, { viewportOnly: true }),
    s('lesson-done', `/learn/quantitative-aptitude/profit-and-loss${C}`),
    s('lesson-hindi', `/hi/learn/quantitative-aptitude/profit-and-loss${C}`),
    s('lesson-resume', '/learn/quantitative-aptitude/percentage'),
    { name: 'lesson-visitor', path: '/learn/quantitative-aptitude/time-and-work' },
  ],
};
