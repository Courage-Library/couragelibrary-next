/**
 * STEP3-ALIGN — which rows step 3 of the bulk importer shows, remembered for the current batch in this browser, so "Edit CSV"
 * and a new paste come back to the same view. Only the filter's name and the batch's exam / section ids are kept: no text of
 * the CSV. Storage can be off or full, so every access is in try / catch. Gate: scripts/test_step3_align.cjs.
 */
export type CheckFilter = "all" | "problems" | "duplicates";

export const FILTER_KEY = "cl-bulk-step3-filter-1";

/** a batch = its exam and section (of the first row); a corrected CSV of the same batch has the same ones */
export function batchOf(rows: ReadonlyArray<Record<string, string>>): string {
  const r = rows[0];
  return r ? `${(r.category_id ?? "").trim().toLowerCase()}|${(r.pattern_section_id ?? "").trim().toLowerCase()}` : "";
}

export function readFilter(batch: string): CheckFilter {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(FILTER_KEY) ?? "null");
    if (!v || typeof v !== "object") return "all";
    const { b, f } = v as { b?: unknown; f?: unknown };
    return b === batch && (f === "problems" || f === "duplicates") ? f : "all";
  } catch {
    return "all";
  }
}

export function keepFilter(batch: string, filter: CheckFilter): void {
  try {
    window.localStorage.setItem(FILTER_KEY, JSON.stringify({ b: batch, f: filter }));
  } catch {
    // not remembered: the next check starts with "All"
  }
}

export function forgetFilter(): void {
  try {
    window.localStorage.removeItem(FILTER_KEY);
  } catch {
    // nothing to forget
  }
}
