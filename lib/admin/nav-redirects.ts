/**
 * ADMIN-IA-1 phase B: every admin address that moved, old → new. Pure (no React, no env): next.config.ts turns each
 * entry into a permanent (308) redirect, and the NAV-IA-1 gate checks that every retired address is here and that its
 * target is a real page. Exact paths only (the query string is kept by Next); never a prefix rule, so a new nested
 * route (e.g. /admin/exams/knowledge) can never be captured by an old parent's redirect.
 */
export const ADMIN_REDIRECTS: ReadonlyArray<{ from: string; to: string }> = [
  // CONTENT › Questions (tabs + the import action)
  // ADMIN-UX-11 (owner design 147): Drafts became Review (drafts waiting) + Add questions; Import became Add questions ›
  // Bulk import. Old addresses go straight to the new page (no redirect chains).
  { from: "/admin/questions/factory", to: "/admin/questions/review" },
  { from: "/admin/review/focus", to: "/admin/questions/review" },
  { from: "/admin/bulk-import", to: "/admin/questions/add/bulk" },
  { from: "/admin/questions/drafts", to: "/admin/questions/review" },
  { from: "/admin/questions/import", to: "/admin/questions/add/bulk" },
  // STUDENTS › Reports & support
  { from: "/admin/question-reports", to: "/admin/support/question-reports" },
  { from: "/admin/reports", to: "/admin/support/question-reports" },
  { from: "/admin/community", to: "/admin/support/flags" },
  // CONTENT › Lessons (the generator is the "New lesson" action; ADMIN-UX-9: the legacy tab is retired, so the old
  // Content Studio addresses go straight to the Lessons list — one hop)
  { from: "/admin/lessons/generate", to: "/admin/lessons/new" },
  { from: "/admin/content", to: "/admin/lessons" },
  { from: "/admin/content/topics", to: "/admin/lessons" },
  // EXAMS
  { from: "/admin/lessons/coverage", to: "/admin/coverage" },
  { from: "/admin/lessons/notes", to: "/admin/exams/notes" },
  { from: "/admin/exam-knowledge", to: "/admin/knowledge" }, // ADMIN-UX-6
  { from: "/admin/schedules", to: "/admin/exams/cycles" },
  // ADMIN-UX-5 (D2): the 7-day daily program left Exams › Cycles for Tests › Test programs
  { from: "/admin/exams/cycles/daily-program", to: "/admin/mock-tests/programs" },
  { from: "/admin/categories", to: "/admin/exams" },
  // CONTENT › Master tree
  { from: "/admin/taxonomy", to: "/admin/master-tree" },
  // TESTS › Mock tests
  { from: "/admin/patterns", to: "/admin/mock-tests/patterns" },
  // ADMIN-UX-12 (owner D4): the Sections tab is gone (sections live on each pattern's page); both old addresses go
  // straight to Patterns (no chain)
  { from: "/admin/sections", to: "/admin/mock-tests/patterns" },
  { from: "/admin/mock-tests/sections", to: "/admin/mock-tests/patterns" },
  { from: "/admin/mock-tests-management", to: "/admin/mock-tests" },
  // STUDENTS › Students
  { from: "/admin/users", to: "/admin/students" },
  { from: "/admin/pro-library", to: "/admin/students/library-pro" },
  // SETTINGS
  { from: "/admin/billing", to: "/admin/payments" },
  { from: "/admin/premium", to: "/admin/payments/premium" },
  { from: "/admin/settings", to: "/admin/system" },
  { from: "/admin/design-system", to: "/admin/system/design" },
  // retired (Q-D, 2026-10-29): the Descriptive CMS could not create anything; the feature is a future phase
  { from: "/admin/descriptive", to: "/admin" },
];

/**
 * RBAC-RB follow-up (owner 23 Dec 2026): Settings is a sidebar group with direct items, so there is no settings tab row
 * and no /admin/settings page. An old /admin/settings?tab=<name> link goes straight to that page (exact tab value only;
 * next.config.ts places these BEFORE the plain /admin/settings → /admin/system redirect). Next keeps the query string; each
 * page ignores an unknown tab value.
 */
export const SETTINGS_TAB_REDIRECTS: ReadonlyArray<{ tab: string; to: string }> = [
  { tab: "team", to: "/admin/team" },
  { tab: "roles", to: "/admin/team" },
  { tab: "security", to: "/admin/mfa" },
  { tab: "mfa", to: "/admin/mfa" },
  { tab: "access", to: "/admin/access" },
  { tab: "free-pro", to: "/admin/access" },
  { tab: "prompts", to: "/admin/prompts" },
  { tab: "system", to: "/admin/system" },
  { tab: "design", to: "/admin/system/design" },
  { tab: "payments", to: "/admin/payments" },
  { tab: "premium", to: "/admin/payments/premium" },
];
