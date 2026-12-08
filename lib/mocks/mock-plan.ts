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
 * SECTION-CHOICE-GROUP (migration 161): a plan item carries its choice group when the plan holds >= 2 members of it
 * (one member alone is a normal section — fn_mock_build applies the same rule); totals count ONE member per group;
 * the plan is short only when a normal section is short or NO member of a group has enough questions.
 * MOCK-MEDIUM (migration 163): the medium is the mock's own (mock_tests.medium, read by fn_mock_build itself); the plan
 * passes it to the short sentence only ("has 5 published in Hindi medium"). A section's eligible count is the mock's own
 * (fn_mock_eligible_counts: in the medium, not in another mock of the exam + medium — Q7); inMedium counts before the
 * no-reuse rule, so the sentence can say why a section is short.
 * No import: several offline gates load this file on its own (lib/mocks/medium.ts holds the same labels).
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
  /** 157: sections of one pattern with the same group are alternatives (the candidate takes one) */
  choice_group?: string | null;
};

export type MockTemplateLike = { pattern_id: string | null; test_type: string | null; description: string | null };

export type MockPlanItem = {
  patternSectionId: string;
  subjectId: string;
  sectionName: string;
  required: number;
  marksPerQuestion: number;
  negativeMark: number;
  /** SECTION-CHOICE-GROUP: the group when the plan holds >= 2 of its members, else null (a normal section) */
  choiceGroup: string | null;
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
  const members = new Map<string, number>();
  for (const ps of target) if (ps.choice_group) members.set(ps.choice_group, (members.get(ps.choice_group) ?? 0) + 1);
  return target.map((ps) => ({
    patternSectionId: ps.id,
    subjectId: ps.subject_id,
    sectionName: ps.section_name,
    required: meta.questionCount && target.length === 1 ? Number(meta.questionCount) : ps.num_questions || 25,
    marksPerQuestion: storedNumber(ps.marks_per_question, 2),
    negativeMark: storedNumber(ps.negative_mark, 0),
    choiceGroup: ps.choice_group && (members.get(ps.choice_group) ?? 0) >= 2 ? ps.choice_group : null,
  }));
}

/** totals come from the sections, never from typed values — every normal section + ONE member per choice group */
export function planTotals(plan: MockPlanItem[]): { questions: number; marks: number } {
  const seen = new Set<string>();
  const counted = plan.filter((s) => {
    if (!s.choiceGroup) return true;
    if (seen.has(s.choiceGroup)) return false;
    seen.add(s.choiceGroup);
    return true;
  });
  return {
    questions: counted.reduce((a, s) => a + s.required, 0),
    marks: Math.round(counted.reduce((a, s) => a + s.required * s.marksPerQuestion, 0) * 100) / 100,
  };
}

/** fn_mock_build refuses a group whose members differ (questions / marks / negative mark): the same check, for the admin */
export function unequalGroups(plan: MockPlanItem[]): string[] {
  const sig = new Map<string, Set<string>>();
  for (const s of plan) {
    if (!s.choiceGroup) continue;
    const set = sig.get(s.choiceGroup) ?? new Set<string>();
    set.add(`${s.required}|${s.marksPerQuestion}|${s.negativeMark}`);
    sig.set(s.choiceGroup, set);
  }
  return [...sig.entries()].filter(([, v]) => v.size > 1).map(([k]) => k);
}

/** fn_mock_build's plan argument */
export function planPayload(plan: MockPlanItem[]): Array<{ pattern_section_id: string; required: number }> {
  return plan.map((s) => ({ pattern_section_id: s.patternSectionId, required: s.required }));
}

export type SectionReadiness = { name: string; required: number; eligible: number; inBank: number; short: number; group?: string | null; inMedium?: number };

/**
 * SECTION-CHOICE-GROUP: the sections that make a plan short — a normal section without enough eligible questions, or
 * EVERY member of a group where no member has enough (one full alternative is enough; an empty one is "not available yet")
 */
export function shortSections(sections: SectionReadiness[]): SectionReadiness[] {
  return sections.filter((s) => {
    if (!s.group) return s.eligible < s.required;
    return !sections.some((m) => m.group === s.group && m.eligible >= m.required);
  });
}

/**
 * "Short of questions: English needs 20, has 0 published." — null when nothing is short. MOCK-MEDIUM: with a medium,
 * "… has 3 published in Hindi medium"; when questions exist but are already in another mock of the exam (Q7, never
 * reused), the sentence says so.
 */
export function shortMessage(sections: SectionReadiness[], medium: "en" | "hi" | null = null): string | null {
  const short = shortSections(sections);
  if (short.length === 0) return null;
  const where = medium ? ` in ${medium === "hi" ? "Hindi" : "English"} medium` : "";
  const reused = short.some((s) => typeof s.inMedium === "number" && s.inMedium > s.eligible);
  return `Short of questions: ${short.map((s) => `${s.name} needs ${s.required}, has ${s.eligible} published${where}`).join("; ")}.${reused ? " Questions already in another mock of this exam are not reused." : ""}`;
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
