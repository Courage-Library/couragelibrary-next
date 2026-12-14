/**
 * ADMIN-UX-12 (owner design 148): readiness of a section / a pattern, for the Patterns list, the pattern page and the
 * Mock tests empty state. Pure (no React, no env): the offline gate (scripts/test_admin_ux12.cjs) loads it.
 *
 * The counts come from AdminService.getAdminSections (fn_mock_section_counts, migration 160's rule): a section is ready
 * when its PUBLISHED questions a mock can draw reach the questions it needs — the same rule as the build check
 * (MOCK-SAFETY-1 / SECTION-CARDS). Nothing here decides who may publish: fn_mock_publish still checks on the server.
 *
 * Tone is "ready" (green) or "short" (orange) — never red: a short section is work to do, not an error.
 */

export interface ReadinessSectionInput {
  patternId?: string;
  questionCount: number;
  questionsPublished: number;
  questionsInBank: number;
  /** SECTION-CHOICE-GROUP (161): members of one group are alternatives for the student, but each must be filled to publish */
  choiceGroup?: string | null;
}

export type ReadinessTone = "ready" | "short";

export interface SectionReadiness {
  needed: number;
  published: number;
  inBank: number;
  /** published questions that count toward this section (never more than it needs) */
  filled: number;
  short: number;
  ready: boolean;
  tone: ReadinessTone;
}

export interface PatternReadiness {
  sections: number;
  needed: number;
  filled: number;
  shortSections: number;
  ready: boolean;
  tone: ReadinessTone;
  /** the pattern has a choice group (e.g. a language option): its needed count includes every option */
  hasChoiceGroup: boolean;
}

/**
 * Owner (ADMIN-UX-12 screenshots): the muted note under a pattern's readiness bar when it has a choice group — the build
 * fills every option, so "needed" is more than the questions a student answers. Never names a language (E-04).
 */
export const CHOICE_GROUP_NOTE = "Counts both language options";

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export function sectionReadiness(s: ReadinessSectionInput): SectionReadiness {
  const needed = n(s.questionCount);
  const published = n(s.questionsPublished);
  const inBank = n(s.questionsInBank);
  const filled = Math.min(published, needed);
  const ready = needed > 0 && published >= needed;
  return { needed, published, inBank, filled, short: Math.max(0, needed - published), ready, tone: ready ? "ready" : "short" };
}

/** A pattern with no sections is never ready (the server refuses a mock on it: "Add its sections first"). */
export function patternReadiness(sections: ReadinessSectionInput[]): PatternReadiness {
  const rs = sections.map(sectionReadiness);
  const needed = rs.reduce((a, r) => a + r.needed, 0);
  const filled = rs.reduce((a, r) => a + r.filled, 0);
  const shortSections = rs.filter((r) => !r.ready).length;
  const ready = rs.length > 0 && shortSections === 0;
  const hasChoiceGroup = sections.some((s) => !!s.choiceGroup);
  return { sections: rs.length, needed, filled, shortSections, ready, tone: ready ? "ready" : "short", hasChoiceGroup };
}

/** Sections grouped by pattern id (one pass; no per-pattern read). */
export function readinessByPattern<T extends ReadinessSectionInput>(sections: T[]): Map<string, PatternReadiness> {
  const by = new Map<string, T[]>();
  for (const s of sections) if (s.patternId) by.set(s.patternId, [...(by.get(s.patternId) ?? []), s]);
  const out = new Map<string, PatternReadiness>();
  for (const [id, list] of by) out.set(id, patternReadiness(list));
  return out;
}

/** "12 short · 40 in bank" when short; "Ready" when ready (the section row's words, owner design 148) */
export function sectionReadinessText(r: SectionReadiness): string {
  return r.ready ? `Ready · ${r.inBank} in bank` : `${r.short} short · ${r.inBank} in bank`;
}

/** 0–100, for the bar width */
export function readinessPercent(filled: number, needed: number): number {
  if (!needed) return 0;
  return Math.max(0, Math.min(100, Math.round((filled / needed) * 100)));
}

/**
 * ADMIN-UX-12 (owner D5, on its rebase onto ADMIN-UX-11): "Add questions" opens Questions › Add questions (ADMIN-UX-11's
 * route) with the exam and the section chosen: /admin/questions/add?category=<exam id>&section=<subject id>&subject=<name>
 * (the page resolves them on the server; the name is the fallback when the id is not in its subject list).
 */
export function addQuestionsHref(examId: string, subjectId?: string | null, subjectName?: string | null): string {
  const parts: string[] = [];
  if (examId) parts.push(`category=${encodeURIComponent(examId)}`);
  if (subjectId) parts.push(`section=${encodeURIComponent(subjectId)}`);
  if (subjectName) parts.push(`subject=${encodeURIComponent(subjectName)}`);
  return parts.length ? `/admin/questions/add?${parts.join("&")}` : "/admin/questions/add";
}

/** The pattern's own page (ADMIN-UX-12) */
export const patternPageHref = (patternId: string) => `/admin/mock-tests/patterns/${encodeURIComponent(patternId)}`;
