/**
 * DESIGN-V2-1 P1 screenshot targets (owner #127: the 4 student screens, phone + desktop, before / after; the admin
 * zero-pixel proof on every admin fixture). Student pages run on the fake Supabase (signed in as the fixture student);
 * admin fixtures are static pages of a build made with EXAM_UX_FIXTURE=1 (no sign-in, no data).
 */
'use strict';

module.exports = {
  // the production feature flags that change these pages (wrangler.jsonc "vars", owner-confirmed 2026-12-07)
  env: {
    AGE_GATE_ENABLED: 'true',
    ONBOARDING_ENABLED: 'true',
    PRACTICE_ENABLED: 'true',
    PROFILES_ENABLED: 'true',
    MEMORY_LOCK_ENABLED: 'true',
    SUPPORT_TICKETS_ENABLED: 'true',
    PAYMENTS_ENABLED: 'false',
    PRO_ENABLED: 'false',
  },
  pages: [
    { name: 'dashboard', path: '/dashboard', signedIn: true },
    { name: 'practice', path: '/practice', signedIn: true },
    { name: 'learn', path: '/learn/quantitative-aptitude/percentage', signedIn: true },
    { name: 'mistakes', path: '/mistakes', signedIn: true },
    ...[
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
    ].map((f) => ({ name: `admin-${f.replace(/-fixture$/, '').replace(/^admin-/, '')}`, path: `/dev/${f}${f === 'admin-mfa-fixture' ? '?view=setup-1' : ''}`, admin: true })),
  ],
};
