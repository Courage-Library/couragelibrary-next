/**
 * LEADERBOARD-GATE-1 (R12; pure, unit-tested in scripts/test_leaderboard_gate1.cjs).
 * - Ranks exist only when ≥ RANK_MIN_COHORT REAL students have a scored first attempt of the mock; otherwise the page
 *   shows a plain "Not enough students yet" state — no ranks, no counts, no podium.
 * - MOCK-RULES-1 P1: who counts and the order come from the ONE ranking rule (lib/assessment/ranking.ts, the same as the
 *   result page): first submitted attempt only; test accounts (shared isTestAccount) and the team never count; net marks →
 *   fewer wrong → less SERVER time → earlier submission; equal on all four = the same rank. The time column is the
 *   server time.
 * - A public row is listed ONLY for students who opted in. The viewer always sees their own rank (private), opted in or not.
 * Opt-in (architect ruling, 2026-10-25): ONLY user_profiles.leaderboard_opt_in, written ONLY by fn_set_leaderboard_opt_in
 * (migration 096; under-18 cannot opt in). auth user_metadata is user-writable and is never read for this (#60). Until
 * 096 is applied nobody is opted in: ranked boards list no rows, the viewer still sees their own rank.
 */
import { RANK_MIN_COHORT } from "./display-rules";
import { rankedCohort, type RankRow } from "./ranking";

export type LeaderboardRow = RankRow & { accuracy: number; optedIn: boolean };
export type LeaderboardEntry = { rank: number; userId: string; score: number; accuracy: number; timeSeconds: number };
export type LeaderboardView =
  | { state: "not_enough" }
  | { state: "ranked"; n: number; entries: LeaderboardEntry[]; viewer: (LeaderboardEntry & { optedIn: boolean }) | null };

export const LEADERBOARD_MAX_ROWS = 100;

export function leaderboardView(rows: LeaderboardRow[], viewerId: string | null): LeaderboardView {
  const ranked = rankedCohort(rows) as Array<{ row: LeaderboardRow; rank: number }>;
  if (ranked.length < RANK_MIN_COHORT) return { state: "not_enough" };
  const entry = (x: (typeof ranked)[number]): LeaderboardEntry => ({
    rank: x.rank,
    userId: x.row.userId,
    score: Number(x.row.score),
    accuracy: Number(x.row.accuracy),
    timeSeconds: Number(x.row.serverSeconds ?? 0),
  });
  const me = viewerId ? ranked.find((x) => x.row.userId === viewerId) : undefined;
  return {
    state: "ranked",
    n: ranked.length,
    entries: ranked.filter((x) => x.row.optedIn).slice(0, LEADERBOARD_MAX_ROWS).map(entry),
    viewer: me ? { ...entry(me), optedIn: me.row.optedIn } : null,
  };
}
