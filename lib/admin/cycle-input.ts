/**
 * ADMIN-DATA-1: the recruitment-cycle form → database values, validated ON THE SERVER (createScheduleAction /
 * updateScheduleAction call it; the client form only mirrors it). Pure: no React, no env, no server code, so the gate loads
 * it directly and the admin client may import it (lib/content/safe-url.ts is the one shared link rule).
 *
 * PARTIAL-FORM SAFETY (owner, 2026-12-13): only the fields the form actually SENT are returned. An update then writes only
 * those columns (fn_exam_cycle_save), so a form that does not send a field — an old open tab, another screen — never
 * blanks it. An input sent empty ("") is a deliberate clear → null. This covers every cycle field, old and new.
 *
 * Rules (server + the DB CHECKs as the backstop):
 *   - year 2000–2100; status one of the DB's values (upcoming / active / completed / archived)
 *   - dates are real YYYY-MM-DD days
 *   - applications close on or after they open; the exam window ends on or after it starts
 *   - admit card on or before the exam start (when both are set)                                   [DB CHECK too]
 *   - result on or after the exam end (when both are set; with no end, on or after the exam start) [DB CHECK: vs end]
 *   - official notice link: https:// only AND isSafeUrl, at most 2048 characters                   [DB CHECK too]
 *   - number of posts: a whole number, 0 or more (at most 10,000,000)                              [DB CHECK: >= 0]
 *   - CYCLE-AI-PREFILL (176): tentative dates = exactly "true" or "false" (the form always sends its hidden field)  [NOT NULL]
 */
import { isSafeUrl } from "@/lib/content/safe-url";

export type CycleColumn =
  | "cycle_year"
  | "status"
  | "notification_date"
  | "application_start_date"
  | "application_end_date"
  | "exam_window_start"
  | "exam_window_end"
  | "admit_card_date"
  | "result_date"
  | "official_notice_url"
  | "total_vacancies"
  | "dates_tentative";

type Kind = "year" | "status" | "date" | "url" | "count" | "bool";

/** form field name → column, kind, the label used in messages. Every cycle field, old and new. */
export const CYCLE_FIELDS: ReadonlyArray<{ name: string; column: CycleColumn; kind: Kind; label: string }> = [
  { name: "cycleYear", column: "cycle_year", kind: "year", label: "Cycle year" },
  { name: "status", column: "status", kind: "status", label: "Status" },
  { name: "notificationDate", column: "notification_date", kind: "date", label: "Notification" },
  { name: "applicationStartDate", column: "application_start_date", kind: "date", label: "Apply opens" },
  { name: "applicationEndDate", column: "application_end_date", kind: "date", label: "Apply closes" },
  { name: "examWindowStart", column: "exam_window_start", kind: "date", label: "Exam window start" },
  { name: "examWindowEnd", column: "exam_window_end", kind: "date", label: "Exam window end" },
  { name: "admitCardDate", column: "admit_card_date", kind: "date", label: "Admit card" },
  { name: "resultDate", column: "result_date", kind: "date", label: "Result" },
  { name: "officialNoticeUrl", column: "official_notice_url", kind: "url", label: "Official notice link" },
  { name: "totalVacancies", column: "total_vacancies", kind: "count", label: "Number of posts" },
  { name: "datesTentative", column: "dates_tentative", kind: "bool", label: "Tentative dates" }, // CYCLE-AI-PREFILL (176)
];

/** the status values the database accepts (exam_cycles_status_check) */
export const CYCLE_STATUSES = ["upcoming", "active", "completed", "archived"] as const;
export const NOTICE_URL_MAX = 2048;
export const POSTS_MAX = 10_000_000;

export type CycleValues = Partial<Record<CycleColumn, string | number | boolean | null>>;

export const MSG = {
  year: "The cycle year must be a whole number from 2000 to 2100.",
  status: "Choose a status: Upcoming, Active, Completed or Archived.",
  date: (label: string) => `${label}: enter a real date.`,
  url: "The official notice link must start with https:// and be a complete web address (no spaces).",
  count: "The number of posts must be a whole number, 0 or more.",
  tentative: "Tentative dates: tick the box or leave it empty.",
  applyOrder: "Applications cannot close before they open.",
  examOrder: "The exam window cannot end before it starts.",
  admitCard: "The admit card date must be on or before the exam start.",
  result: "The result date cannot be before the exam ends.",
  resultStart: "The result date cannot be before the exam starts.",
} as const;

/** a real calendar day "YYYY-MM-DD" (2026-02-30 is refused) */
export function isRealDay(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** the official notice link: https only, isSafeUrl, a host, bounded length */
export function isNoticeUrl(v: string): boolean {
  if (v.length > NOTICE_URL_MAX || !isSafeUrl(v) || v !== v.trim()) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && Boolean(u.hostname) && !u.username && !u.password && /^https:\/\//i.test(v);
  } catch {
    return false;
  }
}

/**
 * Reads ONLY the fields present in the form (partial-form safety) and validates each one. `get` / `has` are
 * FormData.get / FormData.has (or a stand-in in the gate).
 */
export function readCycleForm(get: (name: string) => unknown, has: (name: string) => boolean): { values: CycleValues; errors: string[] } {
  const values: CycleValues = {};
  const errors: string[] = [];
  for (const f of CYCLE_FIELDS) {
    if (!has(f.name)) continue; // not sent → not written
    const raw = get(f.name);
    const v = typeof raw === "string" ? raw.trim() : "";
    if (f.kind === "year") {
      const n = Number(v);
      if (!/^\d{4}$/.test(v) || n < 2000 || n > 2100) errors.push(MSG.year);
      else values[f.column] = n;
    } else if (f.kind === "status") {
      const s = v.toLowerCase();
      if (!(CYCLE_STATUSES as readonly string[]).includes(s)) errors.push(MSG.status);
      else values[f.column] = s;
    } else if (f.kind === "bool") {
      // CYCLE-AI-PREFILL (176): NOT NULL in the database, so "" is refused (never a clear)
      if (v !== "true" && v !== "false") errors.push(MSG.tentative);
      else values[f.column] = v === "true";
    } else if (v === "") {
      values[f.column] = null; // a deliberate clear
    } else if (f.kind === "date") {
      if (!isRealDay(v)) errors.push(MSG.date(f.label));
      else values[f.column] = v;
    } else if (f.kind === "url") {
      if (!isNoticeUrl(v)) errors.push(MSG.url);
      else values[f.column] = v;
    } else {
      const n = Number(v);
      if (!/^\d+$/.test(v) || !Number.isSafeInteger(n) || n > POSTS_MAX) errors.push(MSG.count);
      else values[f.column] = n;
    }
  }
  return { values, errors };
}

const day = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/**
 * The order rules over the cycle AS IT WILL BE SAVED: `before` is the stored row (columns; empty for a new cycle),
 * `values` what the form sent. Only a rule that involves a field the form sent can fail (an old inconsistency elsewhere
 * in the row never blocks an unrelated edit).
 */
export function checkCycleOrder(before: CycleValues, values: CycleValues): string[] {
  const m: CycleValues = { ...before, ...values };
  const sent = (...cols: CycleColumn[]) => cols.some((c) => c in values);
  const appStart = day(m.application_start_date), appEnd = day(m.application_end_date);
  const exStart = day(m.exam_window_start), exEnd = day(m.exam_window_end);
  const admit = day(m.admit_card_date), result = day(m.result_date);
  const errors: string[] = [];
  if (appStart && appEnd && appEnd < appStart && sent("application_start_date", "application_end_date")) errors.push(MSG.applyOrder);
  if (exStart && exEnd && exEnd < exStart && sent("exam_window_start", "exam_window_end")) errors.push(MSG.examOrder);
  if (admit && exStart && admit > exStart && sent("admit_card_date", "exam_window_start")) errors.push(MSG.admitCard);
  if (result && exEnd && result < exEnd && sent("result_date", "exam_window_end")) errors.push(MSG.result);
  else if (result && !exEnd && exStart && result < exStart && sent("result_date", "exam_window_start", "exam_window_end")) errors.push(MSG.resultStart);
  return errors;
}

/** the DB refusals (CHECK names, unique year) → the same plain messages */
export function cycleDbMessage(message: string | undefined): string | null {
  const m = message || "";
  if (/uq_exam_cycles_year|duplicate key/.test(m)) return "This exam already has a cycle for that year.";
  if (/exam_cycles_admit_card_before_exam/.test(m)) return MSG.admitCard;
  if (/exam_cycles_result_after_exam/.test(m)) return MSG.result;
  if (/exam_cycles_notice_url_https/.test(m)) return MSG.url;
  if (/exam_cycles_total_vacancies_nonneg/.test(m)) return MSG.count;
  if (/exam_cycles_status_check/.test(m)) return MSG.status;
  if (/EXAM_CYCLE: cycle not found/.test(m)) return "This cycle no longer exists. Reload the page.";
  return null;
}
