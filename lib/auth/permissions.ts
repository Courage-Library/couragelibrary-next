/**
 * RBAC-FIX (owner decisions 20 Dec 2026, docs/auth/RBAC_FIX_DESIGN.md): THE fixed permission list.
 *
 * - A permission exists only here AND in public.permission_catalog (migration 178 seeds the same list; gate RBAC-178
 *   fails if the two differ in keys, areas or owner-only flags). Adding one = a reviewed code change + a migration.
 * - OWNER-ONLY permissions are held by the single built-in Owner and can never be put in a role (a database trigger
 *   refuses them).
 * - RBAC-FIX R-A / 179: + exams.branding, system.branding (Admin preset; they were admin-only actions without a key) and
 *   tickets.reply for Staff (staff could reply to tickets before). 63 keys, 11 owner-only.
 * - PRESETS are the five built-in starter roles (the Owner may edit them later). Staff = exactly what app_metadata
 *   role "staff" could do before RBAC-FIX, less the owner-only deletes and the ★ items the owner accepted.
 * Pure data: no imports, safe for client and server bundles.
 */

export type PermissionArea =
  | "team"
  | "questions"
  | "mocks"
  | "live_tests"
  | "exams"
  | "knowledge"
  | "syllabus"
  | "lessons"
  | "current_affairs"
  | "adaptive"
  | "engagement"
  | "people"
  | "community"
  | "system"
  | "money";

export interface PermissionDef {
  readonly key: string;
  readonly area: PermissionArea;
  readonly label: string;
  readonly ownerOnly: boolean;
}

const p = (key: string, area: PermissionArea, label: string, ownerOnly = false): PermissionDef => ({ key, area, label, ownerOnly });

export const PERMISSIONS: readonly PermissionDef[] = Object.freeze([
  p("team.dashboard", "team", "Open the admin studio overview and search"),

  p("questions.view", "questions", "See questions, the taxonomy tree and coverage"),
  p("questions.add", "questions", "Add questions (single, AI prompt, bulk upload)"),
  p("questions.import_bulk", "questions", "Run a bulk question import"),
  p("questions.edit", "questions", "Edit question drafts, status, hierarchy and subtopics"),
  p("questions.review", "questions", "Review questions: approve, reject, request changes"),
  p("questions.publish", "questions", "Publish a question version"),
  p("questions.bulk_publish", "questions", "Approve or publish questions in bulk"),
  p("questions.delete", "questions", "Delete a question", true),

  p("mocks.edit", "mocks", "Edit patterns, sections, schedules, mock tests and daily programs"),
  p("mocks.publish", "mocks", "Publish or unpublish a mock test"),
  p("mocks.delete", "mocks", "Delete a pattern or section", true),

  p("live_tests.manage", "live_tests", "Create and run live tests"),
  p("live_tests.results", "live_tests", "Publish live-test results, rewards and certificates"),
  p("analytics.view", "live_tests", "See live-test intelligence and results analytics"),

  p("exams.edit", "exams", "Edit exams, cycles, posts, bodies and categories"),
  p("exams.publish", "exams", "Publish an exam", true),
  p("exams.archive", "exams", "Archive an exam", true),
  p("exams.branding", "exams", "Change exam and body logos and category icons"),
  p("exams.delete", "exams", "Delete an exam", true),

  p("knowledge.edit", "knowledge", "Write exam knowledge drafts"),
  p("knowledge.review", "knowledge", "Review exam knowledge"),
  p("knowledge.publish", "knowledge", "Compile and publish exam knowledge"),

  p("syllabus.edit", "syllabus", "Edit syllabus drafts"),
  p("syllabus.publish", "syllabus", "Publish or archive a syllabus version"),
  p("syllabus.intake", "syllabus", "Run syllabus intake, exam syllabus and map sessions"),
  p("taxonomy.manage", "syllabus", "Change the master tree"),

  p("lessons.edit", "lessons", "Write lessons, translations and exam notes"),
  p("lessons.publish", "lessons", "Publish lessons and exam notes"),
  p("courses.launch", "lessons", "Launch a course"),
  p("lessons.preview", "lessons", "Preview a course before it is live"),

  p("current_affairs.edit", "current_affairs", "Write current-affairs articles and quizzes"),
  p("current_affairs.publish", "current_affairs", "Review and publish current affairs"),
  p("current_affairs.import", "current_affairs", "Import current-affairs articles"),
  p("current_affairs.delete", "current_affairs", "Delete a current-affairs article", true),

  p("adaptive.view", "adaptive", "See the adaptive engine's health and intelligence"),
  p("adaptive.calibrate", "adaptive", "Recalibrate items and flag question versions"),
  p("adaptive.configure", "adaptive", "Change adaptive engine settings and algorithms"),

  p("prompts.manage", "engagement", "Edit and activate AI prompts"),
  p("achievements.manage", "engagement", "Manage achievements"),
  p("rewards.manage", "engagement", "Manage rewards and the reward policy"),

  p("students.view_basic", "people", "See the student list and a student's basic details"),
  p("tickets.view", "people", "See support tickets"),
  p("tickets.reply", "people", "Reply to and close support tickets"),
  p("feedback.view", "people", "See feedback"),
  p("question_reports.manage", "people", "Handle question reports"),

  p("moderation.act", "community", "Moderate community posts and flags"),
  p("community.verify_answers", "community", "Mark community answers as verified"),
  p("institutes.manage", "community", "Create and manage institutes and batches"),
  p("descriptive.manage", "community", "Manage descriptive questions and rubrics"),
  p("descriptive.evaluate", "community", "Evaluate descriptive answers"),
  p("student_progress.view", "community", "See students' learning records (mistakes, decks, battles)"),
  p("flashcards.manage", "community", "Manage flashcard decks"),
  p("battles.manage", "community", "Manage quiz battles"),
  p("search.manage", "community", "Manage search indexes and logs"),

  p("system.view", "system", "See system status, design and coverage pages"),
  p("audit.view", "system", "Read the admin activity log"),
  p("system.branding", "system", "Change brand assets and gallery photos"),

  p("roles.manage", "money", "Manage team roles and members", true),
  p("payments.view", "money", "See payments and every money figure", true),
  p("payments.refund", "money", "Approve refunds", true),
  p("pro.grant", "money", "Grant or revoke Pro and passes", true),
  p("pricing.manage", "money", "Set access policy, paywall and premium configuration", true),
]);

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

const ASSIGNABLE = PERMISSIONS.filter((x) => !x.ownerOnly).map((x) => x.key);

/** The five built-in starter roles (key → permissions). The Owner is not a role. */
export const PRESETS: Readonly<Record<"admin" | "staff" | "faculty" | "support" | "moderator", { name: string; permissions: readonly string[] }>> = Object.freeze({
  admin: { name: "Admin", permissions: ASSIGNABLE },
  staff: {
    name: "Staff",
    permissions: [
      "team.dashboard",
      "questions.view", "questions.add", "questions.edit", "questions.review", "questions.publish",
      "mocks.edit", "mocks.publish",
      "live_tests.manage", "live_tests.results",
      "exams.edit",
      "knowledge.edit", "knowledge.review", "knowledge.publish",
      "syllabus.edit",
      "lessons.preview",
      "current_affairs.edit", "current_affairs.publish",
      "adaptive.calibrate",
      "achievements.manage",
      "tickets.view", "tickets.reply", "feedback.view",
      "moderation.act", "community.verify_answers",
      "descriptive.manage", "descriptive.evaluate", "student_progress.view",
      "flashcards.manage", "battles.manage", "search.manage",
    ],
  },
  faculty: { name: "Faculty", permissions: ["descriptive.evaluate", "community.verify_answers"] },
  support: {
    name: "Support",
    permissions: ["team.dashboard", "students.view_basic", "tickets.view", "tickets.reply", "feedback.view", "question_reports.manage"],
  },
  moderator: { name: "Moderator", permissions: ["team.dashboard", "moderation.act", "community.verify_answers"] },
});

const KEYS = new Set(PERMISSIONS.map((x) => x.key));

/** True only for a key in the fixed list (an unknown key is never granted). */
export function isPermissionKey(key: unknown): key is PermissionKey {
  return typeof key === "string" && KEYS.has(key);
}
