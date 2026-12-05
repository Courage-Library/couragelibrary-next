/**
 * ADMIN-DRAFT-EXAMS (owner, 2026-12-05): a pattern is set up BEFORE an exam goes live, so the admin pickers of the setup
 * pages (Mock Tests › Patterns, Mock Tests › Sections, Exams › Cycles) list every exam — active AND draft (is_active =
 * false; "Archive" on the exams page sets an exam back to draft, there is no separate archived state). Exams of the
 * hidden "internal" category (QA fixtures) are left out. Draft exams are marked "(Draft)".
 *
 * Pure (no I/O): the service reads the rows with the service role on admin pages only, after the page guard. Public
 * pages never call this; their reads keep `is_active = true` (gate ADMIN-DRAFT-EXAMS pins both).
 */

export interface DraftExamRow {
  id: string;
  title: string;
  slug: string;
  category: string;
  category_id: string | null;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

export interface DraftCycleRow {
  exam_id: string;
  status: string | null;
  exam_patterns: { id: string; is_active: boolean | null; total_questions: number | null }[] | null;
}

export interface ExamOptionItem {
  id: string;
  title: string;
  slug: string;
  category: string;
  description: string | null;
  isActive: boolean;
  patternsCount: number;
  schedulesCount: number;
  mockTestsCount: number;
  questionsCount: number;
  createdAt: string;
}

/**
 * The listed exams + the draft exams (not internal, not already listed), drafts after the active ones, each by title.
 * Counts for a draft mirror what the public policies would show: cycles not archived, active patterns; no mocks.
 */
export function withDraftExams<T extends ExamOptionItem>(
  listed: T[],
  drafts: DraftExamRow[],
  internalCategoryIds: string[],
  cycles: DraftCycleRow[],
): (T | ExamOptionItem)[] {
  const seen = new Set(listed.map((e) => e.id));
  const internal = new Set(internalCategoryIds);
  const extra: ExamOptionItem[] = drafts
    .filter((d) => !d.is_active && !seen.has(d.id) && !(d.category_id && internal.has(d.category_id)))
    .map((d) => {
      const own = cycles.filter((c) => c.exam_id === d.id && c.status !== "archived");
      const patterns = own.flatMap((c) => (c.exam_patterns || []).filter((p) => p.is_active === true));
      return {
        id: d.id,
        title: d.title,
        slug: d.slug,
        category: d.category,
        description: d.description,
        isActive: false,
        patternsCount: patterns.length,
        schedulesCount: own.length,
        mockTestsCount: 0,
        questionsCount: patterns.reduce((a, p) => a + (p.total_questions || 0), 0),
        createdAt: d.created_at,
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
  return [...listed, ...extra];
}

/** The option text of an exam in an admin picker: a draft exam is marked. */
export function examOptionLabel(e: { title: string; isActive: boolean }): string {
  return e.isActive ? e.title : `${e.title} (Draft)`;
}

/** The exam of a row whose embedded exam is hidden by RLS (a draft exam): look it up by the cycle's exam_id. */
export function resolveExam<E extends { id: string; title: string; slug: string }>(
  embedded: Partial<E> | null | undefined,
  examId: string | null | undefined,
  byId: Map<string, E>,
): Partial<E> {
  if (embedded && embedded.id) return embedded;
  return (examId ? byId.get(examId) : undefined) ?? {};
}
