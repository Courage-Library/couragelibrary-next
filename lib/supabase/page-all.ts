/**
 * ROW-LIMIT (Max rows = 1000 on the Data API, never changed): read EVERY row of a query in pages of 1000. The query must
 * have a stable order (the builder orders by a unique column, e.g. .order("id")). Stops at `max` rows (default 20,000),
 * which callers treat as a bound, not a silent cut: `truncated` says so.
 */
export const PAGE_SIZE = 1000;

export async function pageAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  max = 20_000,
): Promise<{ data: T[]; error: unknown; truncated: boolean }> {
  const out: T[] = [];
  for (let from = 0; from < max; from += PAGE_SIZE) {
    const to = Math.min(from + PAGE_SIZE, max) - 1;
    const { data, error } = await build(from, to);
    if (error) return { data: out, error, truncated: false };
    const rows = data || [];
    out.push(...rows);
    // ROW-LIMIT-FIX: a short page ends the read — but a page cut by `max` (to + 1 < from + PAGE_SIZE) is not short
    if (rows.length < to - from + 1) return { data: out, error: null, truncated: false };
  }
  return { data: out, error: null, truncated: true };
}

/** ROW-LIMIT-FIX: a read of every row that failed or would be cut short — never shown as a shorter list. */
export class RowLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RowLimitError";
  }
}

/**
 * ROW-LIMIT-FIX (owner, 2026-12-05): pageAll that FAILS VISIBLY. Every row, or a thrown RowLimitError when the read
 * errors or hits `max` (truncated). Use it where a partial list would be silently wrong (the admin question bank, an
 * allow-list). Callers with a result type (fail("DB_ERROR", …)) may use pageAll and map `error` / `truncated` themselves.
 * Gate: scripts/test_row_limit_fix.cjs (ROW-LIMIT-FIX).
 */
export async function readAllRows<T>(
  label: string,
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  max = 20_000,
): Promise<T[]> {
  const r = await pageAll(build, max);
  if (r.error) throw new RowLimitError(`${label}: the read failed`);
  if (r.truncated) throw new RowLimitError(`${label}: more than ${max} rows — refusing to show a cut-short list`);
  return r.data;
}
