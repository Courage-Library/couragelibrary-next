/**
 * MOCK-RULES-1 P1 — THE ranking rule of a mock (decision 105 "Ranking — LeetCode-style"; pure, unit-tested in
 * scripts/test_mock_rules1_p1.cjs). Used by the result page (rank / percentile) and the leaderboard, so both always agree.
 *
 *   who counts   each student's FIRST submitted attempt only (earliest submitted_at); a later attempt is practice and is
 *                never ranked. MOCK-RULES 2a (193): an attempt the database started as practice (test_attempts.is_practice,
 *                e.g. a Pro re-attempt or a Daily archive paper) is never ranked and never counts as the first attempt. Test accounts (the shared isTestAccount rule, lib/admin/test-accounts.ts) and the team
 *                (the caller passes `team` from the team tables, lib/auth/team-roles.server.ts — RBAC-FIX R-A) never count.
 *   order        1) higher net marks (official, after negative marking) → 2) fewer wrong answers → 3) less time on the
 *                SERVER clock (submitted_at − started_at) → 4) earlier submitted_at. Equal on all four = the same rank.
 *   gate         nothing below RANK_MIN_COHORT real students (unchanged; the stage-based display is a later phase).
 */
import { RANK_MIN_COHORT } from "./display-rules";
import { isTestAccount } from "../admin/test-accounts";

/**
 * An account for the ranking: its e-mail and whether it is a team account. `team` is computed by the server caller with
 * the ONE team rule, teamRolesOf (lib/auth/team-roles.server.ts: the team tables, never app_metadata / user_metadata) — this
 * module stays pure and never re-implements it.
 */
export type RankAccount = { email?: string | null; team: boolean };

/** Never ranked: a test account (shared rule) or a team account (admin / staff). Unknown account → counted. */
export function isRankingExcluded(account: RankAccount | null | undefined): boolean {
  if (!account) return false;
  return isTestAccount(account.email) || account.team === true;
}

export type RankRow = {
  userId: string;
  attemptId: string;
  /** net marks after negative marking */
  score: number;
  wrong: number;
  /** server time of the attempt (submitted_at − started_at, capped at the paper length); null = unknown → ranks last */
  serverSeconds: number | null;
  /** ISO submitted_at of the attempt */
  submittedAt: string;
  excluded: boolean;
  /** MOCK-RULES 2a: started as a practice attempt (test_attempts.is_practice) — never ranked */
  practice?: boolean;
};
export type Standing = { rank: number; percentile: number; n: number };

const ms = (iso: string) => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
};
const usable = (r: RankRow) => Number.isFinite(Number(r.score)) && Number.isFinite(ms(r.submittedAt));
/** MOCK-RULES 2a: a row that can be ranked at all (scored, submitted, not a practice attempt) */
const rankable = (r: RankRow) => usable(r) && r.practice !== true;
const byFirst = (a: RankRow, b: RankRow) => ms(a.submittedAt) - ms(b.submittedAt) || a.attemptId.localeCompare(b.attemptId);

/** < 0 when a ranks ABOVE b; 0 = a true tie (same rank). */
export function compareRank(a: RankRow, b: RankRow): number {
  const score = Number(b.score) - Number(a.score);
  if (score !== 0) return score;
  const wrong = Number(a.wrong || 0) - Number(b.wrong || 0);
  if (wrong !== 0) return wrong;
  const sa = a.serverSeconds ?? Number.POSITIVE_INFINITY;
  const sb = b.serverSeconds ?? Number.POSITIVE_INFINITY;
  if (sa !== sb) return sa < sb ? -1 : 1;
  const ta = ms(a.submittedAt);
  const tb = ms(b.submittedAt);
  return ta === tb ? 0 : ta < tb ? -1 : 1;
}

/** The ranked cohort: each counted student's FIRST submitted attempt (excluded accounts dropped). */
export function firstSubmittedAttempts(rows: RankRow[]): RankRow[] {
  const first = new Map<string, RankRow>();
  for (const r of [...rows].filter(rankable).sort(byFirst)) {
    if (!first.has(r.userId)) first.set(r.userId, r);
  }
  return [...first.values()].filter((r) => !r.excluded);
}

/** True when this attempt is its student's first submitted attempt of the mock (false = practice, unranked). */
export function isFirstSubmittedAttempt(rows: RankRow[], attemptId: string): boolean {
  const me = rows.find((r) => r.attemptId === attemptId);
  if (!me) return true; // unknown here: no "unranked" claim
  if (me.practice === true) return false; // MOCK-RULES 2a: a practice attempt is never the ranked one
  const mine = rows.filter((r) => r.userId === me.userId && rankable(r)).sort(byFirst);
  return mine.length === 0 || mine[0].attemptId === attemptId;
}

/**
 * Standing of ONE attempt: null unless it is its student's first submitted attempt, the student counts, and the cohort
 * has ≥ RANK_MIN_COHORT students. rank = 1 + students ranked above; percentile = share of the OTHER students ranked
 * below (floored). n = students in the cohort.
 */
export function attemptStanding(rows: RankRow[], attemptId: string): { standing: Standing | null; firstAttempt: boolean } {
  const firstAttempt = isFirstSubmittedAttempt(rows, attemptId);
  const me = rows.find((r) => r.attemptId === attemptId);
  if (!me || !firstAttempt || me.excluded || !rankable(me)) return { standing: null, firstAttempt };
  const cohort = firstSubmittedAttempts(rows);
  const n = cohort.length;
  if (n < RANK_MIN_COHORT) return { standing: null, firstAttempt };
  const others = cohort.filter((r) => r.userId !== me.userId);
  if (others.length === 0) return { standing: null, firstAttempt };
  const above = others.filter((o) => compareRank(o, me) < 0).length;
  const below = others.filter((o) => compareRank(o, me) > 0).length;
  return { standing: { rank: above + 1, percentile: Math.floor((below * 100) / others.length), n }, firstAttempt };
}

/** The whole cohort in rank order (rank = 1 + students strictly above; ties share it), stable by userId. */
export function rankedCohort(rows: RankRow[]): Array<{ row: RankRow; rank: number }> {
  const cohort = firstSubmittedAttempts(rows);
  return cohort
    .map((row) => ({ row, rank: 1 + cohort.filter((o) => compareRank(o, row) < 0).length }))
    .sort((a, b) => a.rank - b.rank || compareRank(a.row, b.row) || a.row.userId.localeCompare(b.row.userId));
}
