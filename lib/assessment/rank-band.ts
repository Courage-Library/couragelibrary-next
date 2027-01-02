/**
 * UI-3 (owner D1, 1 Jan 2027) — what the mock result may say about a student's position. Early stage of the rank display
 * strategy (MOCK_RULES_FREE_PRO "Rank display strategy", owner 11 Dec 2026): the PERCENTILE BAND only — "Top 1%",
 * "Top 5%", "Top 10%", "Top 25%", "Top 50%" or "Keep going" — and only when at least RANK_MIN_COHORT (30) real students'
 * first attempts rank that mock. Never a rank number (no "number 412", no "of N") and never the percentile number itself
 * (percentile is a Pro analysis). Pure; the standing comes from lib/assessment/ranking.ts attemptStanding().
 * The growing (1,000+) and big (10,000+) stages are not built: their thresholds become configuration first (backlog
 * RANK-STAGE-CONFIG), so this early-stage rule is the only display until then.
 */
import { canShowRank } from "./display-rules";

export const RANK_BANDS = [1, 5, 10, 25, 50] as const;
export const KEEP_GOING = "Keep going";

/**
 * percentile = the share of the OTHER ranked students below this attempt (0–100, floored), so the share at or above it is
 * 100 − percentile: the band is the smallest "Top X%" that contains it. null = nothing may be said.
 */
export function percentileBand(standing: { percentile: number; n: number } | null | undefined): string | null {
  if (!standing || !canShowRank(standing.n)) return null;
  const p = Number(standing.percentile);
  if (!Number.isFinite(p) || p < 0 || p > 100) return null;
  const top = 100 - p;
  const band = RANK_BANDS.find((b) => top <= b);
  return band === undefined ? KEEP_GOING : `Top ${band}%`;
}
