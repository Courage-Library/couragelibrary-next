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
    const { data, error } = await build(from, Math.min(from + PAGE_SIZE, max) - 1);
    if (error) return { data: out, error, truncated: false };
    const rows = data || [];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return { data: out, error: null, truncated: false };
  }
  return { data: out, error: null, truncated: true };
}
