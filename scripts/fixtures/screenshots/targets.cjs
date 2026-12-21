/**
 * DESIGN-V2-1 P1 screenshot targets (owner #127: the 4 student screens, phone + desktop, before / after; the admin
 * zero-pixel proof on every admin fixture). Student pages run on the fake Supabase (signed in as the fixture student);
 * admin fixtures are static pages of a build made with EXAM_UX_FIXTURE=1 (no sign-in, no data).
 */
'use strict';

// the 15 admin fixtures: the zero-pixel proof that the admin stays pinned to palette B
const ADMIN = [
  'admin-buttons-fixture',
  'admin-sidebar-fixture',
  'admin-ux8-fixture',
  'admin-ux12-fixture',
  'admin-ux13-fixture',
  'coverage-fixture',
  'dashboard-fixture',
  'exam-page-fixture',
  'image-upload-fixture',
  'lessons-fixture',
  'master-tree-fixture',
  'admin-mfa-fixture',
  'notes-fixture',
  'questions-fixture',
  'syllabus-fixture',
].map((f) => ({ name: `admin-${f.replace(/-fixture$/, '').replace(/^admin-/, '')}`, path: `/dev/${f}${f === 'admin-mfa-fixture' ? '?view=setup-1' : ''}`, admin: true }));

// the production feature flags that change these pages (wrangler.jsonc "vars", owner-confirmed 2026-12-07)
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

module.exports = {
  // P1 (the default set): the 4 student screens + the admin fixtures, production flags
  env: PROD_ENV,
  pages: [
    { name: 'dashboard', path: '/dashboard', signedIn: true },
    { name: 'practice', path: '/practice', signedIn: true },
    { name: 'learn', path: '/learn/quantitative-aptitude/percentage', signedIn: true },
    { name: 'mistakes', path: '/mistakes', signedIn: true },
    ...ADMIN,
  ],
  sets: {
    // DESIGN-V2-1 P2 (status colours + coin): result page, review card, auth errors, the coin chip, the expo coin + the
    // admin zero-pixel proof. COINS_ENABLED=true in BOTH builds only so the coin visuals render (production: coins off).
    p2: {
      env: { ...PROD_ENV, COINS_ENABLED: 'true' },
      pages: [
        { name: 'result', path: '/dev/result-fixture?coins=1', el: 'div:has(> [data-tiles])' },
        { name: 'review-card', path: '/dev/result-fixture?filter=wrong', click: '[data-review-row="wrong"]', el: '[data-review-card="wrong"]' },
        // form errors, option B (owner 20 Dec 2026): sign-in, sign-up, password reset (request + set new), phone + desktop
        { name: 'auth-login-error', path: '/dev/auth-fixture?view=login-error', el: 'form[data-auth-form]' },
        { name: 'auth-login-network', path: '/dev/auth-fixture?view=login-network', el: 'form[data-auth-form]' },
        { name: 'auth-signup-error', path: '/dev/auth-fixture?view=signup-error', el: 'form[data-auth-form]' },
        { name: 'auth-signup-consent', path: '/dev/auth-fixture?view=signup-consent', el: '[data-consent]' },
        { name: 'auth-forgot-error', path: '/dev/auth-fixture?view=forgot-error', el: 'form[data-auth-form]' },
        { name: 'auth-reset-error', path: '/dev/auth-fixture?view=reset-error', el: 'form[data-auth-form]' },
        { name: 'auth-reset-expired', path: '/dev/auth-fixture?view=reset-expired', el: 'form[data-auth-form]' },
        { name: 'dashboard-coins', path: '/dashboard', signedIn: true, el: '.glass-dark:has([data-coin-ui])' },
        { name: 'expo-coins', path: '/expo', keys: Array(6).fill('ArrowRight'), el: '.xp-scene--coins' },
        { name: 'footer-coins', path: '/dev/auth-fixture?view=login-error', el: '[data-footer-coins]' },
        ...ADMIN,
      ],
    },
  },
};
