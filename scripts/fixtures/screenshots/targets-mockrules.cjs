/**
 * MOCK-RULES 2a screenshot targets (approved mockup 127, 5 tabs), phone 390 × 844 and desktop 1440 × 900 each, on the fake
 * Supabase with data/mock-rules.cjs (made-up student who is also the fixture Owner). Each target sets the Free limits
 * switch in setup() — the shared state of the data module (same module instance as the runner's) — before the page loads:
 *   ON  = the switch after payments go-live (a Free student sees the limits)
 *   OFF = early access (everyone treated as Pro: nothing locked, practice re-attempts for everyone)
 * Run (heavy; outside the repo):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data mock-rules --targets targets-mockrules.cjs --out <dir>
 *   … --set paid  (the same lock screens with PAYMENTS_ENABLED=true: the "See Pro →" link shows, as after go-live)
 * Steps only open the confirm box and type the phrase; nothing is submitted (the fake ignores writes anyway).
 */
'use strict';
const data = require('../fake-supabase/data/mock-rules.cjs');

const S = data.state;
const ID = data().ids; // deterministic ids (the factory has no side effects)

// the production flags (wrangler.jsonc vars, as targets.cjs); payments stay closed in production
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

const on = async () => { S.freeLimits = true; };
const off = async () => { S.freeLimits = false; };
const page = (name, path, setup, extra = {}) => ({ name, path, signedIn: true, setup, ...extra });
const topicPath = `/practice/session?topic=${ID.TOPIC_TEST}&exam=${ID.EXAM_SLUG}&n=10`;

// tab 1 · limit reached (the mock's instructions page): series, sectional, PYQ, daily archive; OFF: nothing locked
const LIMITS = [
  page('limit-series-on', `/mock-tests/${ID.M_SERIES2}`, on, { el: '[data-mock-lock]' }),
  page('limit-sectional-on', `/mock-tests/${ID.M_SECT}`, on, { el: '[data-mock-lock]' }),
  page('limit-pyq-on', `/mock-tests/${ID.M_PYQ_2025}`, on, { el: '[data-mock-lock]' }),
  page('limit-daily-on', `/mock-tests/${ID.M_DAILY}`, on, { el: '[data-mock-lock]' }),
  page('limit-series-off', `/mock-tests/${ID.M_SERIES2}`, off),
];
// tab 2 · re-attempt: the result page (attempts card) and the completed mock's instructions page
const REATTEMPT = [
  page('result-on', `/mock-tests/${ID.A1}/result`, on, { el: 'section[aria-labelledby="attempts-title"]' }),
  page('result-off', `/mock-tests/${ID.A1}/result`, off, { el: 'section[aria-labelledby="attempts-title"]' }),
  page('reattempt-instructions-on', `/mock-tests/${ID.M_SERIES1}`, on),
  page('reattempt-instructions-off', `/mock-tests/${ID.M_SERIES1}`, off, { el: '[data-reattempt]' }),
];
// tab 3 · topic tests: ON = "3 of 3 free topic tests used today"; OFF = the set starts
const TOPIC = [
  page('topic-limit-on', topicPath, on, { el: '[data-topic-limit]' }),
  page('topic-limit-off', topicPath, off),
];
// tab 4 · mistake drill: ON = the "latest 20" note; OFF = no note
const DRILL = [
  page('drill-on', '/mistakes/drill', on, { el: '[data-drill-window]' }),
  page('drill-off', '/mistakes/drill', off),
];
// tab 5 · the Owner's Free limits switch: OFF, ON, and the typed confirm open (phrase typed, not submitted)
const ADMIN = [
  page('admin-switch-off', '/admin/access', off, { el: '[data-free-limits]' }),
  page('admin-switch-on', '/admin/access', on, { el: '[data-free-limits]' }),
  page('admin-switch-confirm', '/admin/access', off, {
    el: '[data-free-limits]',
    steps: async (p) => {
      await p.locator('[data-free-limits] button').first().click();
      await p.waitForSelector('[data-free-limits-confirm]');
      await p.locator('#fl-confirm').fill('TURN ON FREE LIMITS');
      await p.waitForTimeout(200);
    },
  }),
];

module.exports = {
  env: PROD_ENV,
  pages: [...LIMITS, ...REATTEMPT, ...TOPIC, ...DRILL, ...ADMIN],
  sets: {
    // after payments go-live: the lock boxes carry "See Pro →" (PAYMENTS_ENABLED=true; production today: false)
    paid: {
      env: { ...PROD_ENV, PAYMENTS_ENABLED: 'true' },
      pages: [...LIMITS.filter((t) => t.setup === on), REATTEMPT[0], REATTEMPT[2], TOPIC[0]],
    },
  },
};
