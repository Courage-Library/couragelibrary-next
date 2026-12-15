import { notFound } from "next/navigation";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { NewDraftMenu } from "@/components/admin/syllabus/new-draft-menu";
import { SyllabusVersionList } from "@/components/admin/syllabus/version-list";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import type { SyllabusVersionRow } from "@/types/syllabus";

/**
 * ADMIN-CONSISTENCY-1 test fixture: the REAL /admin/syllabus screen parts (the shared header with the exam picker and
 * New draft, the version list with its count tiles) composed exactly as app/(site)/admin/syllabus/page.tsx does, with
 * made-up data, for the owner's screenshots — WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - the footer link is a plain <a> (a fixture is not admin code: ADMIN-SHELL-1 AS-3); it looks the same
 *   - no server read: every row is invented (fake ids, exam names only, no people); the archive / new-draft buttons call
 *     the real server actions, which refuse without an admin session (nothing can change)
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EXAM = { id: id(1), slug: "ssc-cgl", title: "SSC CGL" };
const PICKER: PickerExam[] = [
  { id: id(1), title: "SSC CGL", isActive: true, categoryId: id(50), categoryName: "SSC", categoryOrder: 1 },
  { id: id(2), title: "SSC CHSL", isActive: true, categoryId: id(50), categoryName: "SSC", categoryOrder: 1 },
  { id: id(3), title: "SSC GD Constable", isActive: true, categoryId: id(50), categoryName: "SSC", categoryOrder: 1 },
  { id: id(4), title: "RRB NTPC", isActive: false, categoryId: id(51), categoryName: "Railways", categoryOrder: 2 },
];
const CYCLES = [
  { id: id(20), cycle_year: 2026 },
  { id: id(21), cycle_year: 2025 },
];
const v = (n: number, over: Partial<SyllabusVersionRow>): SyllabusVersionRow => ({
  id: id(100 + n),
  exam_id: EXAM.id,
  exam_cycle_id: id(20),
  tier: null,
  version_number: n,
  version_tag: `v${n}`,
  status: "ARCHIVED",
  source_kind: "MANUAL",
  is_active: false,
  created_at: "2026-11-02T06:00:00Z",
  published_at: "2026-11-03T06:00:00Z",
  archived_at: "2026-12-01T06:00:00Z",
  supersedes_version_id: null,
  ...over,
});
const VERSIONS: SyllabusVersionRow[] = [
  v(4, { status: "DRAFT", published_at: null, archived_at: null, created_at: "2026-12-14T06:00:00Z", source_kind: "IMPORT" }),
  v(3, { status: "PUBLISHED", is_active: true, archived_at: null, published_at: "2026-12-02T06:00:00Z" }),
  v(2, { exam_cycle_id: id(21) }),
  v(1, { exam_cycle_id: id(21), source_kind: "LEGACY_MIGRATION" }),
];

export default function SyllabusFixturePage() {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const setup = { hasPattern: true, hasCycle: true, createPatternHref: null, addCycleHref: null, addSubjectsHref: `/admin/syllabus/exams/${EXAM.id}`, isAdmin: true };
  return (
    <div className="flex flex-col gap-6 font-sans text-cl-charcoal">
      <StudioPageHeader
        title="Syllabus"
        description="One published syllabus per exam. Drafts are edited, then published."
        picker={<ExamPicker exams={PICKER} selectedId={EXAM.id} action="/admin/syllabus" />}
        primary={<NewDraftMenu key={EXAM.id} exam={EXAM} cycles={CYCLES} versions={VERSIONS} isAdmin setup={setup} />}
      />
      <SyllabusVersionList
        exam={EXAM}
        cycles={CYCLES}
        versions={VERSIONS}
        publishers={{ [id(103)]: { name: "Asha (admin)", at: "2026-12-02T06:00:00Z" } }}
        counts={{ [id(103)]: { subjects: 4, topics: 86, subtopics: 412, questionsLinked: 3180 } }}
        isAdmin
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
