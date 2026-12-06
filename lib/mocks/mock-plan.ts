/**
 * MOCK-SAFETY-1 (owner, 2026-12-06) — which sections a mock takes and how many questions each needs (the targeting
 * rule moved unchanged out of the old lazy builder, AssessmentService.ensureMockTestQuestions):
 *   - sectional / daily_sectional: the template's activeSectionId (pattern section id or subject id), else by the
 *     weekday in the slug (monday → section 1 … thursday → 4), else the first section
 *   - mixed: friday → sections 1 + 2, saturday → 3 + 4, else the first two
 *   - anything else (full_length …): every section of the pattern
 *   required = the template's questionCount when ONE section is targeted, else the section's num_questions (25 when unset)
 * MOCK-SECTION-PATTERN: only sections of the template's OWN pattern are ever considered.
 * Pure (no I/O): the "mock is buildable" check, the admin totals and fn_mock_build (migration 160, which re-checks
 * the plan) all start from this plan.
 */

export type PatternSectionRow = {
  id: string;
  pattern_id: string;
  subject_id: string;
  section_name: string;
  num_questions: number | null;
  marks_per_question: number | string | null;
  negative_mark: number | string | null;
  section_order: number;
};

export type MockTemplateLike = { pattern_id: string | null; test_type: string | null; description: string | null };

export type MockPlanItem = {
  patternSectionId: string;
  subjectId: string;
  sectionName: string;
  required: number;
  marksPerQuestion: number;
  negativeMark: number;
};

/** a number as stored (0 stays 0); only a missing value takes the default */
export function storedNumber(v: number | string | null | undefined, fallback: number): number {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function planMockSections(tpl: MockTemplateLike | null, mockSlug: string, sections: PatternSectionRow[]): MockPlanItem[] {
  const patternId = tpl?.pattern_id ?? null;
  if (!patternId) return [];
  const all = sections.filter((ps) => ps.pattern_id === patternId).sort((a, b) => a.section_order - b.section_order);
  if (all.length === 0) return [];
  let meta: { activeSectionId?: string; questionCount?: number } = {};
  try {
    meta = JSON.parse(tpl?.description || "{}") || {};
  } catch {
    meta = {};
  }
  const slug = mockSlug || "";
  let target: PatternSectionRow[] = [];
  if (tpl?.test_type === "sectional" || tpl?.test_type === "daily_sectional") {
    if (meta.activeSectionId) target = all.filter((ps) => ps.id === meta.activeSectionId || ps.subject_id === meta.activeSectionId);
    if (target.length === 0) {
      if (slug.includes("monday")) target = all.filter((ps) => ps.section_order === 1);
      else if (slug.includes("tuesday")) target = all.filter((ps) => ps.section_order === 2);
      else if (slug.includes("wednesday")) target = all.filter((ps) => ps.section_order === 3);
      else if (slug.includes("thursday")) target = all.filter((ps) => ps.section_order === 4);
      else target = [all[0]];
    }
  } else if (tpl?.test_type === "mixed") {
    if (slug.includes("friday")) target = all.filter((ps) => ps.section_order === 1 || ps.section_order === 2);
    else if (slug.includes("saturday")) target = all.filter((ps) => ps.section_order === 3 || ps.section_order === 4);
    else target = all.slice(0, 2);
  } else {
    target = all;
  }
  return target.map((ps) => ({
    patternSectionId: ps.id,
    subjectId: ps.subject_id,
    sectionName: ps.section_name,
    required: meta.questionCount && target.length === 1 ? Number(meta.questionCount) : ps.num_questions || 25,
    marksPerQuestion: storedNumber(ps.marks_per_question, 2),
    negativeMark: storedNumber(ps.negative_mark, 0),
  }));
}

/** totals come from the sections, never from typed values */
export function planTotals(plan: MockPlanItem[]): { questions: number; marks: number } {
  return {
    questions: plan.reduce((a, s) => a + s.required, 0),
    marks: Math.round(plan.reduce((a, s) => a + s.required * s.marksPerQuestion, 0) * 100) / 100,
  };
}

/** fn_mock_build's plan argument */
export function planPayload(plan: MockPlanItem[]): Array<{ pattern_section_id: string; required: number }> {
  return plan.map((s) => ({ pattern_section_id: s.patternSectionId, required: s.required }));
}

export type SectionReadiness = { name: string; required: number; eligible: number; inBank: number; short: number };

/** "Short of questions: English needs 20, has 0 published." — null when nothing is short */
export function shortMessage(sections: SectionReadiness[]): string | null {
  const short = sections.filter((s) => s.eligible < s.required);
  if (short.length === 0) return null;
  return `Short of questions: ${short.map((s) => `${s.name} needs ${s.required}, has ${s.eligible} published`).join("; ")}.`;
}

/** the database's MOCK_SHORT error ("MOCK_SHORT: [{section, required, eligible}]") as the same sentence */
export function shortFromDbError(message: string | null | undefined): string | null {
  const m = /MOCK_SHORT: (\[.*\])/.exec(message || "");
  if (!m) return null;
  try {
    const rows = JSON.parse(m[1]) as Array<{ section: string; required: number; eligible: number }>;
    return shortMessage(rows.map((r) => ({ name: r.section, required: r.required, eligible: r.eligible, inBank: 0, short: r.required - r.eligible })));
  } catch {
    return "Short of questions.";
  }
}
