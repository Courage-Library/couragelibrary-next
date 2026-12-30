/**
 * RESIL-MOCK R4 — every request the mock player makes has a time limit. A request that hangs (slow 3G, a stalled
 * server) used to keep "Saving…" or the submit dialog up forever; now it fails after the limit and the existing retry
 * logic takes over (answer-sync backoff, the drain's next round, the auto-submit retry).
 *
 * A request that timed out may still reach the server later (the browser stops waiting; the server may already be
 * writing). answer-sync treats such a save as "uncertain" and sends the latest answer once more after HEAL_MS
 * (lib/assessment/answer-sync.ts), and the submit compares the server's copy with this device first (R1).
 */
export const SAVE_TIMEOUT_MS = 15_000;
export const SUBMIT_TIMEOUT_MS = 45_000;
export const STATE_TIMEOUT_MS = 10_000;

/** Thrown when the time limit ran out (name "TimeoutError", like the platform's AbortSignal.timeout). */
export class RequestTimeoutError extends Error {
  constructor() {
    super("REQUEST_TIMEOUT");
    this.name = "TimeoutError";
  }
}

export type TimerImpl = { setTimer: (fn: () => void, ms: number) => unknown; clearTimer: (t: unknown) => void };
const realTimers: TimerImpl = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};

/**
 * fetch with a time limit. `doFetch` is only for the offline gate; the browser path calls the global fetch directly
 * (a detached window.fetch called as a method of another object throws "Illegal invocation").
 */
export async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  ms: number,
  doFetch?: (input: string, init: RequestInit) => Promise<Response>,
  timers: TimerImpl = realTimers,
): Promise<Response> {
  const controller = new AbortController();
  const timer = timers.setTimer(() => controller.abort(), ms);
  try {
    const req = { ...init, signal: controller.signal };
    const pending = doFetch ? doFetch(input, req) : fetch(input, req);
    // a fetch that ignores the signal still ends at the limit
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new RequestTimeoutError()), { once: true })),
    ]);
  } catch (e) {
    if (controller.signal.aborted) throw new RequestTimeoutError();
    throw e;
  } finally {
    timers.clearTimer(timer);
  }
}

/**
 * An abort signal that fires after `ms` — for a plain fetch(url, { signal }) (the submit). Built on AbortController +
 * a timer rather than AbortSignal.timeout(), which older phone browsers lack (it would throw and block every submit).
 */
export function timeoutSignal(ms: number, timers: TimerImpl = realTimers): AbortSignal {
  const controller = new AbortController();
  timers.setTimer(() => controller.abort(), ms);
  return controller.signal;
}
