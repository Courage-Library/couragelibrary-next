/**
 * TOPIC-MASTERY-1b — THE rules of the topic status (decision #112) as admin config: the premium_system_configs row
 * TOPIC_MASTERY_RULES (domain GLOBAL). Pure (no server imports), so the editor, the server action and the offline gate
 * share it.
 *
 * It mirrors migration 197 (fn_topic_status) EXACTLY: the same 11 keys, whole numbers, the same ranges and the same 4
 * cross-rules. The function uses a row only when every check passes (else the defaults); the editor refuses anything the
 * function would ignore, so a saved row is always a row the function uses. Gate TOPIC-MASTERY-1B parses the ranges out
 * of the migration text, so the two cannot drift apart.
 */

export const TOPIC_MASTERY_RULES_KEY = "TOPIC_MASTERY_RULES";
export const TOPIC_MASTERY_RULES_DOMAIN = "GLOBAL";

export const RULE_KEYS = [
  "window_days",
  "min_answers",
  "trend_block",
  "weak_below",
  "strong_from",
  "mastered_from",
  "mastered_min_answers",
  "improving_delta",
  "practice_min",
  "mock_min",
  "revise_gap_days",
] as const;
export type RuleKey = (typeof RULE_KEYS)[number];
export type TopicMasteryRules = Record<RuleKey, number>;

/** 197's defaults (owner D6, docs/ops/TOPIC_MASTERY_1_STEP0.md §3 / §4) */
export const DEFAULT_RULES: TopicMasteryRules = {
  window_days: 90,
  min_answers: 10,
  trend_block: 5,
  weak_below: 55,
  strong_from: 75,
  mastered_from: 85,
  mastered_min_answers: 20,
  improving_delta: 10,
  practice_min: 10,
  mock_min: 3,
  revise_gap_days: 3,
};

/** 197's ranges, inclusive (the VALUES list in fn_topic_status) */
export const RULE_RANGES: Record<RuleKey, readonly [number, number]> = {
  window_days: [7, 365],
  min_answers: [2, 200],
  trend_block: [1, 50],
  weak_below: [1, 99],
  strong_from: [1, 100],
  mastered_from: [1, 100],
  mastered_min_answers: [1, 1000],
  improving_delta: [1, 100],
  practice_min: [1, 200],
  mock_min: [1, 200],
  revise_gap_days: [1, 90],
};

/** what each number means, in the editor's words */
export const RULE_LABELS: Record<RuleKey, { label: string; help: string; unit: string }> = {
  window_days: { label: "Window", help: "Only answers from the last N days count for the status.", unit: "days" },
  min_answers: { label: "Enough data from", help: "Distinct questions answered in the window before any status shows.", unit: "questions" },
  trend_block: { label: "Trend block", help: "The trend compares the last N answers with the N before them.", unit: "answers" },
  weak_below: { label: "Weak below", help: "Accuracy under this is Weak, unless it is improving fast.", unit: "%" },
  strong_from: { label: "Strong from", help: "Accuracy at or above this is Strong.", unit: "%" },
  mastered_from: { label: "Mastered from", help: "Accuracy at or above this, with the other Mastered conditions, is Mastered.", unit: "%" },
  mastered_min_answers: { label: "Mastered needs", help: "Distinct questions in the window before a topic can be Mastered.", unit: "questions" },
  improving_delta: { label: "Improving jump", help: "Below Weak, a trend of at least this many points up counts as Improving.", unit: "points" },
  practice_min: { label: "Practised after", help: "Distinct questions answered in topic practice for the Practised step.", unit: "questions" },
  mock_min: { label: "Mocked after", help: "Topic questions answered in submitted mocks for the Mocked step.", unit: "questions" },
  revise_gap_days: { label: "Revised after", help: "A correct answer at least N days after the first answer in the topic.", unit: "days" },
};

export type RulesCheck = { ok: true; rules: TopicMasteryRules } | { ok: false; errors: Partial<Record<RuleKey | "form", string>> };

/** a whole number written the way 197 accepts it (jsonb number, 1–4 digits, no sign, no fraction) */
function wholeNumber(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 9999) return null;
  return v;
}

/**
 * Checks a candidate rules object exactly as fn_topic_status does. Extra keys are refused (the row holds these 11 only).
 */
export function validateRules(input: unknown): RulesCheck {
  const errors: Partial<Record<RuleKey | "form", string>> = {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, errors: { form: "The rules must be an object." } };
  const obj = input as Record<string, unknown>;
  const extra = Object.keys(obj).filter((k) => !(RULE_KEYS as readonly string[]).includes(k));
  if (extra.length) errors.form = "Unknown setting.";
  const out = {} as TopicMasteryRules;
  for (const k of RULE_KEYS) {
    const n = wholeNumber(obj[k]);
    const [lo, hi] = RULE_RANGES[k];
    if (n === null) errors[k] = "Enter a whole number.";
    else if (n < lo || n > hi) errors[k] = `Between ${lo} and ${hi}.`;
    else out[k] = n;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  if (!(out.weak_below < out.strong_from)) errors.strong_from = "Strong must start above Weak.";
  if (!(out.strong_from <= out.mastered_from)) errors.mastered_from = "Mastered must start at or above Strong.";
  if (!(out.min_answers >= 2 * out.trend_block)) errors.min_answers = "At least twice the trend block.";
  if (!(out.mastered_min_answers >= out.min_answers)) errors.mastered_min_answers = "At least the enough-data number.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, rules: out };
}

export type RulesSource = "setting" | "default";

/** The rules in force for a stored row, as the function reads them: an enabled row that passes every check, else the defaults. */
export function rulesInForce(row: { config_value: unknown; is_enabled: boolean } | null | undefined): { rules: TopicMasteryRules; source: RulesSource } {
  if (!row || !row.is_enabled) return { rules: { ...DEFAULT_RULES }, source: "default" };
  const v = row.config_value;
  // 197 ignores keys it does not read, so an extra key does not void a row there; mirror that for "in force"
  const picked = typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(RULE_KEYS.map((k) => [k, (v as Record<string, unknown>)[k]])) : v;
  const c = validateRules(picked);
  return c.ok ? { rules: c.rules, source: "setting" } : { rules: { ...DEFAULT_RULES }, source: "default" };
}

/** parse the editor's text fields (strings) into a candidate object; non-numbers stay invalid */
export function rulesFromForm(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of RULE_KEYS) {
    const raw = fields[k];
    const s = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
    out[k] = /^[0-9]{1,4}$/.test(s) ? Number(s) : s === "" ? null : s;
  }
  return out;
}

export const sameRules = (a: TopicMasteryRules, b: TopicMasteryRules) => RULE_KEYS.every((k) => a[k] === b[k]);
