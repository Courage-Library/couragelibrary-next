/**
 * "12", "2.5", "0.33" — marks with at most two decimals, no trailing zeros. Its own module (UI-3, ROUTE-JS-BUDGET): the
 * leaderboard (client) formats marks only and must not ship the result-analysis rules with it.
 */
export function fmtMarks(n: number): string {
  return String(Number((Number(n) || 0).toFixed(2)));
}
