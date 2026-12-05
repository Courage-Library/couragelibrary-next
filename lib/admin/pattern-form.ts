/**
 * PATTERN-INTAKE-1 P0 (owner, 2026-12-05): the New / Edit pattern form values. Every field is required and checked —
 * the server never fills a blank with a default (it used to fill 100 / 200 / 60 / 0.5 silently). Pure: used by the
 * server actions (the authority) and the form (the "Copy from" choices). Gate: scripts/test_pattern_form.cjs.
 */

export interface PatternFormValues {
  name: string;
  tierName: string;
  totalQuestions: number;
  totalMarks: number;
  durationMinutes: number;
  negativeMarkValue: number;
  isActive: boolean;
}

export const PATTERN_LIMITS = {
  nameMax: 120,
  tierMax: 80,
  questionsMax: 500,
  marksMax: 2000,
  durationMax: 600,
  negativeMax: 10,
} as const;

type Get = (key: string) => FormDataEntryValue | null;

const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");

/** A required number from the form: blank → error, not a default. */
function num(get: Get, key: string, label: string, opts: { min: number; max: number; integer?: boolean; minExclusive?: boolean }, errors: string[]): number {
  const raw = text(get(key));
  if (raw === "") {
    errors.push(`${label} is required.`);
    return NaN;
  }
  const n = Number(raw);
  const low = opts.minExclusive ? n <= opts.min : n < opts.min;
  if (!Number.isFinite(n) || low || n > opts.max || (opts.integer && !Number.isInteger(n))) {
    errors.push(`${label} must be ${opts.integer ? "a whole number" : "a number"} ${opts.minExclusive ? `above ${opts.min}` : `from ${opts.min}`} to ${opts.max}.`);
  }
  return n;
}

/**
 * The checked values of a pattern form, or the plain errors. `isActive` is true ONLY when the "Active" box is ticked
 * (an unticked checkbox sends nothing → inactive).
 */
export function parsePatternForm(get: Get): { ok: true; values: PatternFormValues } | { ok: false; error: string } {
  const errors: string[] = [];
  const name = text(get("name"));
  if (!name) errors.push("Pattern name is required.");
  else if (name.length > PATTERN_LIMITS.nameMax) errors.push(`Pattern name: at most ${PATTERN_LIMITS.nameMax} characters.`);
  const tierName = text(get("tierName"));
  if (!tierName) errors.push("Tier / exam stage is required.");
  else if (tierName.length > PATTERN_LIMITS.tierMax) errors.push(`Tier / exam stage: at most ${PATTERN_LIMITS.tierMax} characters.`);
  const totalQuestions = num(get, "totalQuestions", "Total questions", { min: 1, max: PATTERN_LIMITS.questionsMax, integer: true }, errors);
  const totalMarks = num(get, "totalMarks", "Total marks", { min: 0, max: PATTERN_LIMITS.marksMax, minExclusive: true }, errors);
  const durationMinutes = num(get, "durationMinutes", "Duration (minutes)", { min: 1, max: PATTERN_LIMITS.durationMax, integer: true }, errors);
  const negativeMarkValue = num(get, "negativeMarkValue", "Negative mark per wrong answer", { min: 0, max: PATTERN_LIMITS.negativeMax }, errors);
  if (errors.length) return { ok: false, error: errors.join(" ") };
  const active = get("isActive");
  return { ok: true, values: { name, tierName, totalQuestions, totalMarks, durationMinutes, negativeMarkValue, isActive: active === "on" || active === "true" } };
}

/** The "Copy from" choices: ONLY the selected exam's own existing patterns (never another exam's values). */
export function copySourcesFor<P extends { id: string; categoryId: string }>(patterns: P[], examId: string): P[] {
  if (!examId) return [];
  return patterns.filter((p) => p.categoryId === examId);
}
