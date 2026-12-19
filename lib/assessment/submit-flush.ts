/**
 * MOCK-RULES-1 P1 — answers reach the server BEFORE the attempt is scored (pure; injectable clock / I/O; unit-tested in
 * scripts/test_mock_rules1_p1.cjs).
 *
 * Before: submit called OfflineAnswerQueue.flush once, ignored how it went and scored whatever the server held — an answer
 * still queued after a 503 or a dropped connection was not counted. Now:
 *   1. wait (bounded) until no autosave request is in flight, so an OLDER in-flight write can never land after the newer
 *      value sent by the flush (the server keeps the last write);
 *   2. flush the device queue, and repeat with a growing pause until nothing is left or the rounds run out;
 *   3. report how many answers are still unsent.
 * A manual submit with unsent answers is NOT sent (the student keeps the test and can try again: answers stay on this
 * device). An auto-submit (time over) uses the longer schedule — it fits inside the server's 30 s save grace
 * (SAVE_GRACE_SECONDS) — and then submits anyway: the server refuses saves after the grace, and the submit is stamped at
 * the server deadline.
 */
export type DrainDeps = {
  /** autosave requests currently in flight (answer-sync inFlightCount) */
  inFlight: () => number;
  /** one pass over the device queue (OfflineAnswerQueue.flush); may throw when offline */
  flush: () => Promise<unknown>;
  /** answers still on the device, not confirmed by the server (OfflineAnswerQueue.getPending().length) */
  pending: () => number;
  sleep: (ms: number) => Promise<void>;
};

/** pauses before each flush round: manual 7.5 s in all; auto 11 s — with the in-flight budget ≤ half the 30 s save grace */
export const MANUAL_SUBMIT_WAITS_MS = [0, 500, 1000, 2000, 4000] as const;
export const AUTO_SUBMIT_WAITS_MS = [0, 1000, 2000, 4000, 4000] as const;
/** waiting for in-flight saves: ONE budget for the whole drain, at most IN_FLIGHT_POLLS × IN_FLIGHT_POLL_MS (3 s) */
export const IN_FLIGHT_POLL_MS = 100;
export const IN_FLIGHT_POLLS = 30;

export async function drainBeforeSubmit(deps: DrainDeps, waits: readonly number[]): Promise<{ unsent: number; rounds: number }> {
  let rounds = 0;
  let polls = 0;
  for (const wait of waits) {
    await deps.sleep(wait);
    while (polls < IN_FLIGHT_POLLS && deps.inFlight() > 0) {
      polls++;
      await deps.sleep(IN_FLIGHT_POLL_MS);
    }
    rounds++;
    try {
      await deps.flush();
    } catch {
      // offline / network error: the answers stay queued; the next round tries again
    }
    if (deps.pending() === 0) return { unsent: 0, rounds };
  }
  return { unsent: deps.pending(), rounds };
}

/**
 * A failed AUTO-submit retries by itself (the student may have left the phone): 2 s → 4 s → … capped at 30 s, at most
 * AUTO_SUBMIT_MAX_RETRIES times; the "Try submitting again" button stays available throughout. null = stop retrying.
 */
export const AUTO_SUBMIT_MAX_RETRIES = 10;
export function autoSubmitRetryMs(retriesSoFar: number): number | null {
  if (!Number.isFinite(retriesSoFar) || retriesSoFar < 0 || retriesSoFar >= AUTO_SUBMIT_MAX_RETRIES) return null;
  return Math.min(30_000, 2000 * 2 ** retriesSoFar);
}
