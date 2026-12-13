import { notFound } from "next/navigation";
import { ExamManagementView } from "@/components/admin/exam-onboarding/exam-management-view";
import { CategoriesPanel } from "@/components/admin/exam-onboarding/categories-panel";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { NewDraftMenu } from "@/components/admin/syllabus/new-draft-menu";
import { SyllabusVersionList } from "@/components/admin/syllabus/version-list";
import { KnowledgeModules } from "@/components/admin/knowledge/knowledge-modules";
import { applyExamFilters, categoryChoices, parseExamFilters, type ExamListRow } from "@/lib/admin/exams-list-core";
import type { AdminCategory } from "@/lib/exams/category-admin";
import type { ConductingOrgItem } from "@/services/exam-onboarding/exam-onboarding.service";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { buildSyllabusSetup } from "@/lib/syllabus/setup";
import type { SyllabusVersionCounts } from "@/lib/syllabus/version-counts";
import type { SyllabusVersionRow } from "@/types/syllabus";
import { moduleRow, type ModuleLike } from "@/lib/admin/knowledge-view";

/**
 * ADMIN-BUTTONS-1 test fixture: four REAL admin screens (Exams, Categories, Syllabus, Knowledge › Modules) with made-up
 * data, inside the admin content-area markup, for the owner's screenshots of the admin button restyle — WITHOUT any
 * sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every row below is invented (fake ids, exam names only, no people); buttons that submit call the
 *     real server actions, which refuse without an admin session (nothing can change)
 * ?screen= exams (default) | categories | syllabus | knowledge
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// ------------------------------------------------------------------ exams

const CAT = {
  ssc: { id: id(101), name: "SSC", order: 1 },
  bank: { id: id(102), name: "Banking", order: 2 },
  rly: { id: id(103), name: "Railway", order: 3 },
  upsc: { id: id(104), name: "UPSC", order: 4 },
  qa: { id: id(105), name: "QA (internal)", order: 99 },
};

const ORGS: ConductingOrgItem[] = [
  { id: id(201), name: "Staff Selection Commission", slug: "ssc", isActive: true, logoPath: null, logoAlt: null },
  { id: id(202), name: "Institute of Banking Personnel Selection", slug: "ibps", isActive: true, logoPath: null, logoAlt: null },
  { id: id(203), name: "Railway Recruitment Boards", slug: "rrb", isActive: true, logoPath: null, logoAlt: null },
  { id: id(204), name: "Union Public Service Commission", slug: "upsc", isActive: true, logoPath: null, logoAlt: null },
];
const body = (o: ConductingOrgItem) => ({ id: o.id, name: o.name, logoPath: null, logoAlt: null });

function exam(
  n: number,
  title: string,
  slug: string,
  isActive: boolean,
  category: { id: string; name: string; order: number },
  org: ConductingOrgItem,
  setup: ExamListRow["setup"],
  guides: number,
  year: number | null,
  isInternal = false,
): ExamListRow {
  return {
    id: id(n),
    title,
    slug,
    isActive,
    isInternal,
    category,
    body: body(org),
    logoOverridePath: null,
    logoOverrideAlt: null,
    cycle: year ? { id: id(n + 500), year } : null,
    guides,
    setup,
  };
}

const EXAMS: ExamListRow[] = [
  exam(301, "SSC CGL", "ssc-cgl", true, CAT.ssc, ORGS[0], { pattern: true, syllabus: true, questions: 4210, mocks: 12 }, 7, 2026),
  exam(302, "SSC CHSL", "ssc-chsl", true, CAT.ssc, ORGS[0], { pattern: true, syllabus: true, questions: 2380, mocks: 8 }, 5, 2026),
  exam(303, "SSC MTS", "ssc-mts", false, CAT.ssc, ORGS[0], { pattern: true, syllabus: false, questions: 0, mocks: 0 }, 1, 2026),
  exam(304, "IBPS PO", "ibps-po", true, CAT.bank, ORGS[1], { pattern: true, syllabus: true, questions: 1975, mocks: 6 }, 4, 2026),
  exam(305, "IBPS Clerk", "ibps-clerk", false, CAT.bank, ORGS[1], { pattern: false, syllabus: false, questions: 0, mocks: 0 }, 0, null),
  exam(306, "RRB NTPC", "rrb-ntpc", true, CAT.rly, ORGS[2], { pattern: true, syllabus: true, questions: 3120, mocks: 10 }, 6, 2025),
  exam(307, "RRB Group D", "rrb-group-d", false, CAT.rly, ORGS[2], { pattern: true, syllabus: null, questions: null, mocks: null }, 2, 2026),
  exam(308, "UPSC CSE", "upsc-cse", false, CAT.upsc, ORGS[3], { pattern: false, syllabus: false, questions: 0, mocks: 0 }, 0, 2027),
  exam(309, "QA Sample Exam", "qa-sample-exam", false, CAT.qa, ORGS[0], { pattern: true, syllabus: true, questions: 40, mocks: 1 }, 1, 2026, true),
];

function ExamsScreen({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const filters = parseExamFilters(sp);
  const { rows, counts } = applyExamFilters(EXAMS, filters);
  return (
    <ExamManagementView
      rows={rows}
      counts={counts}
      filters={filters}
      categories={categoryChoices(EXAMS, filters.internal)}
      loadFailed={false}
      conductingOrgs={ORGS}
      canEditLogos
      categoryOptions={Object.values(CAT).map((c) => ({ id: c.id, name: c.name }))}
    />
  );
}

// ------------------------------------------------------------------ categories

const CATEGORIES: AdminCategory[] = [
  { id: CAT.ssc.id, slug: "ssc", name: "SSC", shortDesc: "Staff Selection Commission exams", displayOrder: 1, isActive: true, isInternal: false, iconKey: "ssc", icon: null, activeExams: 2, totalExams: 3 },
  { id: CAT.bank.id, slug: "banking", name: "Banking", shortDesc: "Bank PO and clerk exams", displayOrder: 2, isActive: true, isInternal: false, iconKey: "banking", icon: null, activeExams: 1, totalExams: 2 },
  { id: CAT.rly.id, slug: "railway", name: "Railway", shortDesc: "Railway recruitment exams", displayOrder: 3, isActive: true, isInternal: false, iconKey: "railway", icon: null, activeExams: 1, totalExams: 2 },
  { id: id(106), slug: "police", name: "Police", shortDesc: "State and central police exams", displayOrder: 4, isActive: false, isInternal: false, iconKey: "police", icon: null, activeExams: 0, totalExams: 0 },
  { id: id(107), slug: "defence", name: "Defence", shortDesc: "Defence services exams", displayOrder: 5, isActive: true, isInternal: false, iconKey: "defence", icon: null, activeExams: 0, totalExams: 1 },
  { id: CAT.qa.id, slug: "qa-internal", name: "QA (internal)", shortDesc: "Test exams, never public", displayOrder: 99, isActive: true, isInternal: true, iconKey: "internal", icon: null, activeExams: 0, totalExams: 1 },
];

// ------------------------------------------------------------------ syllabus / knowledge

const PICKER: PickerExam[] = EXAMS.filter((e) => !e.isInternal).map((e) => ({
  id: e.id,
  title: e.title,
  isActive: e.isActive,
  categoryId: e.category.id,
  categoryName: e.category.name,
  categoryOrder: e.category.order,
}));

function SyllabusScreen() {
  const selected = { id: id(301), slug: "ssc-cgl", title: "SSC CGL" };
  const cycles = [
    { id: id(801), cycle_year: 2026 },
    { id: id(802), cycle_year: 2025 },
  ];
  const version = (n: number, status: SyllabusVersionRow["status"], extra: Partial<SyllabusVersionRow>): SyllabusVersionRow => ({
    id: id(700 + n),
    exam_id: selected.id,
    exam_cycle_id: cycles[0].id,
    tier: null,
    version_number: n,
    version_tag: `v${n}`,
    status,
    source_kind: "MANUAL",
    is_active: false,
    created_at: "2026-10-01T05:30:00Z",
    published_at: null,
    archived_at: null,
    supersedes_version_id: null,
    ...extra,
  });
  const versions: SyllabusVersionRow[] = [
    version(3, "DRAFT", { created_at: "2026-12-09T06:10:00Z", supersedes_version_id: id(702) }),
    version(2, "PUBLISHED", { is_active: true, created_at: "2026-11-02T04:00:00Z", published_at: "2026-11-05T09:20:00Z", supersedes_version_id: id(701) }),
    version(1, "ARCHIVED", { exam_cycle_id: cycles[1].id, source_kind: "IMPORT", created_at: "2025-08-14T04:00:00Z", published_at: "2025-08-20T07:00:00Z", archived_at: "2026-11-05T09:20:00Z" }),
  ];
  const publishers: Record<string, { name: string; at: string }> = {
    [id(702)]: { name: "an admin", at: "2026-11-05T09:20:00Z" },
    [id(701)]: { name: "an admin", at: "2025-08-20T07:00:00Z" },
  };
  const counts: Record<string, SyllabusVersionCounts | null> = { [id(702)]: { subjects: 4, topics: 74, subtopics: 212, questionsLinked: 4210 } };
  const isAdmin = true;
  const setup = buildSyllabusSetup({ examId: selected.id, examSlug: selected.slug, cycles, patternCycleIds: new Set([cycles[0].id]), isAdmin });

  return (
    <div className="flex flex-col gap-6 font-sans text-cl-charcoal">
      <header className="flex flex-wrap items-end gap-4" data-syllabus-header="">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="text-h1 font-semibold text-cl-charcoal">Syllabus</h1>
          <p className="mt-1 text-body-sm text-cl-slate">One published syllabus per exam. Drafts are edited, then published.</p>
        </div>
        <ExamPicker exams={PICKER} selectedId={selected.id} action="/admin/syllabus" />
        <NewDraftMenu key={selected.id} exam={selected} cycles={cycles} versions={versions} isAdmin={isAdmin} setup={setup} />
      </header>
      <SyllabusVersionList
        key={selected.id}
        exam={selected}
        cycles={cycles}
        versions={versions}
        publishers={publishers}
        counts={counts}
        isAdmin={isAdmin}
        loadError={false}
        setup={setup}
      />
      <p className="text-body-sm text-cl-slate" data-taxonomy-footer="">
        Topic names are managed in{" "}
        <a href="/admin/master-tree" className="focus-ring rounded-badge font-medium text-cl-blue-text underline underline-offset-2">
          Taxonomy
        </a>
        .
      </p>
    </div>
  );
}

const MODULES: ModuleLike[] = [
  { moduleKey: "overview", title: "Exam overview", isCycleSpecific: false, applicability: "APPLICABLE", status: "PUBLISHED", versionId: id(601), versionNumber: 3, lastUpdated: "2026-11-28T06:00:00Z" },
  { moduleKey: "eligibility", title: "Eligibility", isCycleSpecific: true, applicability: "APPLICABLE", status: "PUBLISHED", versionId: id(602), versionNumber: 2, lastUpdated: "2026-11-20T06:00:00Z" },
  { moduleKey: "exam_pattern", title: "Exam pattern", isCycleSpecific: true, applicability: "APPLICABLE", status: "IN_REVIEW", versionId: id(603), versionNumber: 1, lastUpdated: "2026-12-10T06:00:00Z" },
  { moduleKey: "selection_process", title: "Selection process", isCycleSpecific: false, applicability: "APPLICABLE", status: "APPROVED", versionId: id(604), versionNumber: 1, lastUpdated: "2026-12-08T06:00:00Z" },
  { moduleKey: "important_dates", title: "Important dates", isCycleSpecific: true, applicability: "APPLICABLE", status: "DRAFT", versionId: id(605), versionNumber: 1, lastUpdated: "2026-12-11T06:00:00Z" },
  { moduleKey: "salary", title: "Salary and posts", isCycleSpecific: false, applicability: "APPLICABLE", status: "NOT_STARTED" },
  { moduleKey: "cut_offs", title: "Previous cut-offs", isCycleSpecific: true, applicability: "REQUIRES_CYCLE", status: "BLOCKED" },
  { moduleKey: "physical_test", title: "Physical test", isCycleSpecific: false, applicability: "NOT_APPLICABLE", status: "NOT_STARTED" },
];

function KnowledgeScreen() {
  const cycles = [
    { id: id(801), year: 2026 },
    { id: id(802), year: 2025 },
  ];
  return (
    <KnowledgeModules
      pickerExams={PICKER}
      examId={id(301)}
      examSlug="ssc-cgl"
      cycles={cycles}
      cycleId={cycles[0].id}
      cycleYear={2026}
      rows={MODULES.map(moduleRow)}
      queueCount={3}
      loadError={null}
    />
  );
}

export default async function AdminButtonsFixturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const screen = Array.isArray(sp.screen) ? sp.screen[0] : sp.screen;
  if (screen === "categories") return <CategoriesPanel categories={CATEGORIES} canEdit />;
  if (screen === "syllabus") return <SyllabusScreen />;
  if (screen === "knowledge") return <KnowledgeScreen />;
  return <ExamsScreen sp={sp} />;
}
