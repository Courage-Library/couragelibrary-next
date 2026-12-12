/**
 * ADMIN-UX-2 fixes (decision 134): the two set-up steps shown when an exam has no syllabus yet —
 *   1. Add the exam pattern   → "Create pattern" (New pattern with the exam + cycle filled in, then back here);
 *                               no cycle yet → "Add a cycle first" (D5); ✓ once a pattern exists
 *   2. Build the syllabus     → "Add subjects" (exam by exam, admin only — D4), disabled until step 1 is done
 * Pure: the page passes what it read (read-only) and gets links back. The pages behind the links guard themselves.
 */
export interface SyllabusSetup {
  hasPattern: boolean;
  hasCycle: boolean;
  /** New pattern prefilled (null when the exam has no cycle) */
  createPatternHref: string | null;
  /** Exams › Cycles for this exam (when it has no cycle yet) */
  addCycleHref: string | null;
  /** exam by exam (null until a pattern exists, and for staff) */
  addSubjectsHref: string | null;
  isAdmin: boolean;
}

export function buildSyllabusSetup(input: {
  examId: string;
  examSlug: string;
  /** newest first */
  cycles: Array<{ id: string }>;
  patternCycleIds: Set<string>;
  isAdmin: boolean;
}): SyllabusSetup {
  const { examId, examSlug, cycles, patternCycleIds, isAdmin } = input;
  const hasCycle = cycles.length > 0;
  const hasPattern = cycles.some((c) => patternCycleIds.has(c.id));
  // the newest cycle that has no pattern yet, else the newest cycle
  const cycle = cycles.find((c) => !patternCycleIds.has(c.id)) ?? cycles[0] ?? null;
  const back = `/admin/syllabus?exam=${encodeURIComponent(examId)}`;
  const createPatternHref = cycle
    ? `/admin/mock-tests/patterns?new=1&exam=${encodeURIComponent(examId)}&cycle=${encodeURIComponent(cycle.id)}&returnTo=${encodeURIComponent(back)}`
    : null;
  return {
    hasPattern,
    hasCycle,
    createPatternHref,
    addCycleHref: hasCycle ? null : `/admin/exams/cycles?category=${encodeURIComponent(examSlug)}`,
    addSubjectsHref: hasPattern && isAdmin ? `/admin/syllabus/exams/${encodeURIComponent(examId)}` : null,
    isAdmin,
  };
}
