/**
 * DAILY-STUDY-PLAN Phase 1 screenshot targets (owner decision 127): Today's plan section and the /plan page in the six plan states
 * (fake Supabase, data/study-plan.cjs, 127.0.0.1 only). Each target switches the fixture's state before its shot; the
 * shots read only (no Start link is followed, nothing is saved).
 * Run: node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data study-plan --targets targets-plan.cjs --out <dir outside the repo>
 */
'use strict';
const fixture = require('../fake-supabase/data/study-plan.cjs');

const PROD_ENV = { AGE_GATE_ENABLED: 'true', ONBOARDING_ENABLED: 'true', PRACTICE_ENABLED: 'true', PROFILES_ENABLED: 'true', MEMORY_LOCK_ENABLED: 'true', PAYMENTS_ENABLED: 'false', PRO_ENABLED: 'false' };

const shot = (state, page) => ({
  name: `${page === '/plan' ? 'plan' : 'dashboard'}-${state}`,
  path: page,
  signedIn: true,
  setup: async () => fixture.setPlanState(state),
  el: page === '/dashboard' ? '[data-today-plan]' : undefined, // UI-1: Today's own plan rows (the card is gone)
});

module.exports = {
  env: PROD_ENV,
  pages: fixture.STATES.flatMap((s) => [shot(s, '/dashboard'), shot(s, '/plan')]),
};
