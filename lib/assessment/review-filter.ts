/**
 * UI-3 (approved mockup tab "Answer review", owner 1 Jan 2027) — the answer review's filters (All · Wrong · Skipped ·
 * Marked; F4's rule: an answer without a valid key is never "wrong" — isWrong / isSkipped in result-analysis) and its
 * first view from the URL (?filter=&q=). Pure; safe on the server and the client. Kept out of result-analysis so a client
 * page that needs only a formatter (the leaderboard: format-marks.ts) ships none of the filters (ROUTE-JS-BUDGET).
 */
import { isSkipped, isWrong, type AnalysisQuestion } from "./result-analysis";

export type ReviewFilter = "all" | "wrong" | "skipped" | "marked";
export const REVIEW_FILTERS: ReadonlyArray<{ value: ReviewFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "wrong", label: "Wrong" },
  { value: "skipped", label: "Skipped" },
  { value: "marked", label: "Marked" },
];

export function filterReview<T extends AnalysisQuestion>(qs: T[], f: ReviewFilter): T[] {
  if (f === "wrong") return qs.filter(isWrong);
  if (f === "skipped") return qs.filter(isSkipped);
  if (f === "marked") return qs.filter((q) => q.isMarked);
  return qs;
}

export function reviewCounts(qs: AnalysisQuestion[]): Record<ReviewFilter, number> {
  return { all: qs.length, wrong: qs.filter(isWrong).length, skipped: qs.filter(isSkipped).length, marked: qs.filter((q) => q.isMarked).length };
}

/** ?filter= when valid, else Wrong when there are wrong answers, else All; ?q= only when it is in that view, else its first */
export function initialReview<T extends AnalysisQuestion>(qs: T[], params: { filter?: string | string[]; q?: string | string[] }): { filter: ReviewFilter; q: number | null } {
  const raw = typeof params.filter === "string" ? params.filter : "";
  const asked = REVIEW_FILTERS.find((x) => x.value === raw)?.value;
  const filter: ReviewFilter = asked ?? (filterReview(qs, "wrong").length > 0 ? "wrong" : "all");
  const list = filterReview(qs, filter);
  const n = Number(typeof params.q === "string" ? params.q : NaN);
  const q = Number.isInteger(n) && list.some((x) => x.questionOrder === n) ? n : (list[0]?.questionOrder ?? null);
  return { filter, q };
}
