import { notFound } from "next/navigation";
import { ExamPage, type ExamPageProps } from "@/components/admin/exam-page/exam-page";
import { CHECK_COPY, parseExamTab, type ExamPageReport } from "@/lib/admin/exam-page";
import { EXAM_MODULE_REGISTRY } from "@/services/exam-knowledge/exam-module-registry";

/**
 * ADMIN-UX-17 test fixture: the REAL exam page with made-up rows, for the owner's screenshots — WITHOUT any sign-in,
 * session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every row is invented (fake ids, exam and body names only, no people); the buttons call the real
 *     server actions, which refuse without an admin session (nothing can change)
 * ?tab= overview (default) | details | cycle | posts | syllabus | guides; ?staff=1 as staff see it; ?live=1 a live, ready
 *   exam; ?used=1 students and tests depend on it; ?unreadable=1 syllabus, cycles and posts could not be read; ?new=1 just added
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BLOCKING = ["CHK_SYL_SUBJECTS_PROJECTED", "CHK_SYL_TOPICS_PROJECTED"];
const ADVICE = ["CHK_DATES_NOTIF", "CHK_DATES_APP_WINDOW", "CHK_POSTS_CONFIGURED", "CHK_SRC_VERIFIED", "CHK_QB_MAPPINGS_EXIST", "CHK_MCK_TEMPLATES_CONFIGURED"];
const check = (severity: "BLOCKING" | "RECOMMENDED", isPassed: boolean) => (checkId: string) => ({ id: checkId, dimension: "IDENTITY" as const, severity, title: checkId, description: "", isPassed });

function reportFor(live: boolean, unreadable: boolean): ExamPageReport {
  const blocking = live ? [] : BLOCKING;
  const advice = live ? ["CHK_SRC_VERIFIED"] : ADVICE;
  const passed = Object.keys(CHECK_COPY).filter((c) => !blocking.includes(c) && !advice.includes(c));
  return {
    status: live ? "PUBLISHED" : "IN_PROGRESS",
    examId: id(2),
    cycleId: id(20),
    examTitle: "SSC CHSL",
    examSlug: "ssc-chsl",
    isActive: live,
    isPublishable: blocking.length === 0,
    readinessScore: live ? 97 : 69,
    blockingIssuesCount: blocking.length,
    warningsCount: advice.length,
    blockingIssues: blocking.map(check("BLOCKING", false)),
    warnings: advice.map(check("RECOMMENDED", false)),
    completedChecks: passed.map(check("BLOCKING", true)),
    evaluatedAt: "2026-12-15T06:00:00Z",
    syllabusState: unreadable ? "UNAVAILABLE" : live ? "AVAILABLE" : "NO_SYLLABUS",
    syllabusReason: unreadable ? "READ_FAILED" : null,
  };
}

export default async function ExamPageFixture({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const live = sp.live === "1";
  const used = sp.used === "1";
  const n = (value: number) => (used ? value : 0);
  const props: ExamPageProps = {
    exam: {
      id: id(2),
      title: "SSC CHSL",
      slug: "ssc-chsl",
      orgId: id(60),
      categoryId: id(50),
      description: "SSC CHSL is a Staff Selection Commission recruitment examination for Group C posts such as LDC/JSA, PA/SA and DEO in central government departments and offices.",
      isActive: live,
      bodyName: "Staff Selection Commission",
      categoryName: "SSC",
      logo: null,
      logoOverride: null,
      viewable: true,
    },
    // ?staff=1 the Staff preset; ?admin=1 the Admin preset (no owner-only action); default the Owner (every control)
    can: sp.staff === "1" ? { publish: false, archive: false, delete: false, logo: false, coverage: false } : sp.admin === "1" ? { publish: false, archive: false, delete: false, logo: true, coverage: true } : { publish: true, archive: true, delete: true, logo: true, coverage: true },
    isNew: sp.new === "1",
    initialTab: parseExamTab(typeof sp.tab === "string" ? sp.tab : undefined),
    orgs: [
      { id: id(60), name: "Staff Selection Commission", slug: "ssc", isActive: true, logoPath: "made-up", logoAlt: "made up" },
      { id: id(61), name: "Railway Recruitment Boards", slug: "rrb", isActive: true, logoPath: null, logoAlt: null },
    ],
    categories: [
      { id: id(50), name: "SSC" },
      { id: id(51), name: "Railways" },
    ],
    cycle: { id: id(20), cycleYear: 2026, notificationDate: live ? "2026-04-02" : null, applicationStartDate: live ? "2026-04-02" : null, applicationEndDate: live ? "2026-05-01" : null },
    cycleUnreadable: sp.unreadable === "1",
    posts: sp.unreadable === "1" ? null : live
      ? [
          { id: id(70), examId: id(2), postName: "Lower Division Clerk", postCode: "LDC", department: "Central ministries", classificationGroup: "Group C", payLevel: 2 },
          { id: id(71), examId: id(2), postName: "Data Entry Operator", postCode: "DEO", department: "Central ministries", classificationGroup: "Group C", payLevel: 4 },
        ]
      : [],
    syllabus: sp.unreadable === "1" ? { publishedVersions: null, drafts: null, unitsLinked: null } : { publishedVersions: live ? 1 : 0, drafts: live ? 0 : 1, unitsLinked: live ? 41 : 0 },
    guides: Object.values(EXAM_MODULE_REGISTRY).map((m) => ({ moduleKey: m.key, displayName: m.displayName, purpose: m.purpose, isCycleSpecific: m.isCycleSpecific, requiresSources: m.requiresSources, status: "PUBLISHED" as const, sourcesCount: 2, claimsCount: 0, studioUrl: `/admin/exams/knowledge?examId=${id(2)}&moduleKey=${m.key}` })),
    sourcesVerified: 0,
    report: reportFor(live, sp.unreadable === "1"),
    dependents: {
      eligible: !used,
      reason: "",
      exam: { id: id(2), title: "SSC CHSL", slug: "ssc-chsl", isActive: live, category: "SSC", createdAt: "2026-11-02T06:00:00Z" },
      dependencies: {
        cycles: 1, posts: 0, syllabi: n(2), topics: n(60), knowledgeDocuments: 24, knowledgeVersions: 24, sources: 2, claims: 0, questionMappings: n(840), mockTemplates: n(3), liveTests: 0, testAttempts: n(1204),
        userExamGoals: n(312), userExamReadiness: 0, adaptiveTestConfigs: 0, canonicalSyllabi: 0, curriculumBlueprints: 0, announcements: 0,
      },
      blockers: used ? ["made up"] : [],
      warnings: [],
    },
  };
  return <ExamPage {...props} />;
}
