/**
 * MOCK-RULES 2a (migration 193; owner "go" 27 Dec 2026; approved mockup 127) — the attempt rule's codes and the
 * student-facing copy. Pure (no I/O): the database decides (fn_mock_attempt_decision, enforced by the attempt trigger);
 * this module only names the answers and words them. Pinned by scripts/test_mock_rules_2a.cjs.
 *
 * No rule here reads a slug, a title or a test type: the kind of a mock is mock_templates.mock_kind.
 */

export const MOCK_KINDS = ["DAILY", "CA10", "SERIES", "SECTIONAL", "PYQ", "OTHER"] as const;
export type MockKind = (typeof MOCK_KINDS)[number];

/** what the attempt trigger refuses with (message prefix "<CODE>:") */
export const REFUSAL_CODES = [
  "REFUSED_ONE_ATTEMPT",
  "REFUSED_ARCHIVE_PRO",
  "REFUSED_SERIES_PRO",
  "REFUSED_REATTEMPT_PRO",
  "REFUSED_SECTIONAL_LIMIT",
  "REFUSED_PYQ_LIMIT",
  "MOCK_OCCURRENCE_ALREADY_SUBMITTED",
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];
export type AttemptDecision = "RANKED" | "PRACTICE" | RefusalCode;

/** a start that did not happen, and why (startOrResumeAttempt's outcome) */
export type StartRefusal = RefusalCode | "ALREADY_SUBMITTED" | "NO_ACCESS" | "NOT_STARTABLE" | "CHOICE_REFUSED" | "FAILED";

export function isRefusalCode(x: unknown): x is RefusalCode {
  return typeof x === "string" && (REFUSAL_CODES as readonly string[]).includes(x);
}
export function isAttemptDecision(x: unknown): x is AttemptDecision {
  return x === "RANKED" || x === "PRACTICE" || isRefusalCode(x);
}

/** the refusal code at the start of a database error message ("REFUSED_SERIES_PRO: …"), else null */
export function refusalFromMessage(message: unknown): RefusalCode | null {
  const m = /^([A-Z_]+):/.exec(String(message ?? ""));
  return m && isRefusalCode(m[1]) ? m[1] : null;
}

/** a code from a URL (?limit=…) — only a known one, never echoed text */
export function refusalFromParam(x: unknown): RefusalCode | null {
  return isRefusalCode(x) ? x : null;
}

/** the Free limits of 2a, as the admin row lists them */
export const FREE_LIMITS_SUMMARY = "Series 1 · sectional 1 per subject · PYQ 1 · topic tests 3/day · drill latest 20 · daily archive in Pro";
export const FREE_TOPIC_TESTS_PER_DAY = 3;
export const FREE_DRILL_WINDOW = 20;
export const FREE_LIMITS_CONFIRM = "TURN ON FREE LIMITS";

export type LockCopy = { title: string; detail: string };

/** the lock box of a refused start (mockup tab 1) — `taken` is the title of the paper already used (PYQ) */
export function lockCopy(code: RefusalCode, opts: { seriesCount?: number | null; taken?: string | null } = {}): LockCopy | null {
  switch (code) {
    case "REFUSED_SERIES_PRO":
      return {
        title: "Free includes the first mock of each series.",
        detail: opts.seriesCount && opts.seriesCount > 1 ? `See Pro to take all ${opts.seriesCount} mocks.` : "See Pro to take every mock in the series.",
      };
    case "REFUSED_SECTIONAL_LIMIT":
      return { title: "You have used your free sectional test for this subject.", detail: "See Pro for every sectional test." };
    case "REFUSED_PYQ_LIMIT":
      return {
        title: `Free includes one previous year paper per exam.${opts.taken ? ` You took ${opts.taken}.` : ""}`,
        detail: "See Pro for all years.",
      };
    case "REFUSED_ARCHIVE_PRO":
      return { title: "Past daily mocks are in the Pro archive. Today\u2019s Daily Mock is free.", detail: "See Pro for the archive." };
    case "REFUSED_REATTEMPT_PRO":
      return { title: "Re-attempts are part of Pro", detail: "Practise this mock again, unranked." };
    case "REFUSED_ONE_ATTEMPT":
    case "MOCK_OCCURRENCE_ALREADY_SUBMITTED":
      return { title: "You have taken today\u2019s paper.", detail: "The next one opens tomorrow." };
    default:
      return null;
  }
}

/** codes whose lock box carries "See Pro →" (when payments are open) */
export function needsPro(code: RefusalCode): boolean {
  return code !== "REFUSED_ONE_ATTEMPT" && code !== "MOCK_OCCURRENCE_ALREADY_SUBMITTED";
}

export const SEE_PRO = { label: "See Pro \u2192", href: "/pricing" } as const;

/** mockup tab 2 */
export const REATTEMPT_COPY = {
  button: "Re-attempt (practice, not ranked)",
  note: "Your rank stays from your first attempt. No coins for practice.",
  listTitle: "Your attempts",
  listNote: "Only your first attempt counts for rank, Global Rank and coins.",
  ranked: "Ranked",
  practice: "Practice",
  notRanked: "not ranked",
} as const;

/** mockup tab 3 */
export const TOPIC_LIMIT_COPY = {
  title: (used: number, limit: number) => `${used} of ${limit} free topic tests used today`,
  detail: "New ones tomorrow. Pro has no daily limit.",
  howItCounts: "A topic test counts when it starts. The exam diagnostic doesn\u2019t count. The limit resets at midnight (India time).",
} as const;

/** mockup tab 4 */
export const DRILL_WINDOW_COPY = {
  lead: "Free drills use your ",
  strong: `latest ${FREE_DRILL_WINDOW} mistakes`,
  tail: ". Pro drills the whole vault with spaced revision.",
} as const;

/** mockup tab 5 */
export const ADMIN_SWITCH_COPY = {
  label: "Free limits",
  off: "OFF: every student gets everything (\u201ceverything free during early access\u201d), including practice re-attempts.",
  on: "ON: Free students see the limits above. Pro students are not affected.",
  confirmTitle: `Type ${FREE_LIMITS_CONFIRM} to confirm`,
  confirmLead: "Turn on only together with payments go-live. Also set Mistake Drills to Free on the access page in the same step.",
  cancel: "Cancel",
  turnOn: "Turn on",
  ownerOnly: "Owner only. Every change writes an audit row.",
  notOwner: "Only the owner can change this.",
} as const;

/** the tag on a mock card: "Free" when this student may start it, "Pro" when a 2a limit refuses it */
export function cardTag(decision: AttemptDecision | null): "Free" | "Pro" {
  return decision && isRefusalCode(decision) && needsPro(decision) ? "Pro" : "Free";
}

/** ISO weekday (Monday 1 … Sunday 7) of a day name as the daily-program admin stores it ("monday" …); null when unknown */
export function isoWeekdayOf(day: unknown): number | null {
  const i = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].indexOf(String(day ?? "").toLowerCase());
  return i < 0 ? null : i + 1;
}

/**
 * MOCK-RULES 2a: the fields a template writer sets (193 makes mock_kind NOT NULL; daily_weekday only for DAILY). Typed
 * loosely until the generated types carry the columns (TYPES-1:C-MOCK-RULES-193) — a spread, so no cast is needed.
 */
export function MOCK_KIND_FIELDS(kind: MockKind, weekday?: number): Record<string, string | number | null> {
  return { mock_kind: kind, daily_weekday: kind === "DAILY" ? (weekday ?? null) : null };
}
