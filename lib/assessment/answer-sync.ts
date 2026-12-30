/**
 * F3 (R7) — answer autosave for the mock player. Pure engine with injectable fetch / timers / clock (unit-tested
 * offline: scripts/test_f3_player.cjs, scripts/test_resil_mock.cjs).
 *   - every change is kept on the device first (OfflineAnswerQueue) and debounced PER QUESTION (a save for question A
 *     is never cancelled by a save for question B);
 *   - "saved" ONLY when the server confirms ({ success: true }); any other answer → "retrying" with exponential backoff
 *     (1 s → 2 s → 4 s … capped at 30 s) until it lands; offline → "offline" (kept on this device, syncs when back);
 *   - HTTP 409 (the attempt is closed: submitted / time over) stops retrying for good → "closed";
 *   - the status is derived from what is still pending, never optimistic.
 * RESIL-MOCK:
 *   - R1 ordered saves: at most ONE request per question is on the wire. A newer tap waits for the request in flight and
 *     is sent when it returns, so an older answer can never arrive after a newer one (the server keeps the last write).
 *     A save whose delivery is unknown (timeout, network error, a 5xx other than our own 503) is "uncertain": its late
 *     copy may still land, so the latest answer is sent once more HEAL_MS after that request (the copy stays on the
 *     device until then).
 *   - R2 a lost session is NOT time over: 401 → "signed_out", 404 (signed in as someone else) → "wrong_account".
 *     Sending pauses; every answer stays on the device and in the queue; resume() (after signing in again) sends them.
 */
export type SaveStatus = "saved" | "saving" | "retrying" | "offline" | "closed" | "signed_out" | "wrong_account";
export type AnswerPayload = { selectedOption: string | null; isMarkedForReview: boolean; timeSpentSeconds: number };
export type SyncDeps = {
  post: (body: Record<string, unknown>) => Promise<{ status: number; json: () => Promise<unknown> }>;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
  isOnline: () => boolean;
  /** local persistence of not-yet-confirmed answers (OfflineAnswerQueue) */
  keep: (mockQuestionId: string, a: AnswerPayload) => void;
  forget: (mockQuestionId: string) => void;
  onStatus: (s: SaveStatus) => void;
  /** clock for the heal window (ms); default Date.now */
  now?: () => number;
};

export const DEBOUNCE_MS = 150;
/** R1: a save whose delivery is unknown may still land this long after it was sent — the latest answer is re-sent then */
export const HEAL_MS = 30_000;
export const backoffMs = (failures: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, failures - 1));

export type SaveOutcome = "ok" | "closed" | "auth" | "account" | "failed";

/**
 * Server confirmation = HTTP 2xx AND body { success: true } (a 200 with success:false is a FAILURE).
 * R2: 401 = signed out (AUTH_REQUIRED) · 404 = this attempt is not the signed-in account's (ATTEMPT_NOT_FOUND).
 */
export async function confirmed(res: { status: number; json: () => Promise<unknown> }): Promise<SaveOutcome> {
  if (res.status === 409) return "closed";
  if (res.status === 401) return "auth";
  if (res.status === 404) return "account";
  if (res.status < 200 || res.status >= 300) return "failed";
  try {
    const body = (await res.json()) as { success?: unknown } | null;
    return body && body.success === true ? "ok" : "failed";
  } catch {
    return "failed";
  }
}

/** R1: delivery unknown — the request may have reached the server (our own 503 SAVE_FAILED means nothing was written) */
export const deliveryUnknown = (status: number | null) => status === null || (status >= 500 && status !== 503);

export function createAnswerSync(attemptId: string, deps: SyncDeps) {
  type Entry = { answer: AnswerPayload; version: number; failures: number; timer: unknown; inFlight: boolean; uncertainAt: number | null; healing: boolean };
  const pending = new Map<string, Entry>();
  const now = deps.now ?? (() => Date.now());
  let closed = false;
  let blocked: null | "auth" | "account" = null;
  let version = 0;

  const status = (): SaveStatus => {
    if (closed) return "closed";
    if (blocked) return blocked === "auth" ? "signed_out" : "wrong_account";
    const active = [...pending.values()].filter((p) => !p.healing);
    if (active.length === 0) return "saved";
    if (!deps.isOnline()) return "offline";
    return active.some((p) => p.failures > 0) ? "retrying" : "saving";
  };
  const report = () => deps.onStatus(status());

  const send = async (id: string) => {
    const p = pending.get(id);
    if (!p || closed || blocked) return;
    // R1: one request per question on the wire — the one in flight re-sends the newer answer when it returns
    if (p.inFlight) return;
    if (!deps.isOnline()) {
      report();
      return;
    }
    p.inFlight = true;
    const sentVersion = p.version;
    const sentAt = now();
    let outcome: SaveOutcome;
    let httpStatus: number | null = null;
    try {
      const res = await deps.post({ attemptId, mockQuestionId: id, ...p.answer });
      httpStatus = res.status;
      outcome = await confirmed(res);
    } catch {
      outcome = "failed";
    }
    p.inFlight = false;
    if (outcome === "closed") {
      closed = true;
      pending.forEach((x) => deps.clearTimer(x.timer));
      report();
      return;
    }
    if (outcome === "auth" || outcome === "account") {
      // R2: not time over — pause sending; the answer stays pending here and on the device
      blocked = outcome;
      pending.forEach((x) => deps.clearTimer(x.timer));
      report();
      return;
    }
    const cur = pending.get(id);
    if (!cur) return;
    if (outcome === "failed" && deliveryUnknown(httpStatus)) cur.uncertainAt = sentAt;
    if (outcome === "ok") {
      cur.failures = 0;
      if (cur.version !== sentVersion) {
        schedule(id, DEBOUNCE_MS); // a newer change arrived while this one was in flight
      } else if (cur.uncertainAt !== null && now() - cur.uncertainAt < HEAL_MS) {
        // R1: an earlier copy of this answer may still land — send the latest once more when that window has passed
        cur.healing = true;
        schedule(id, cur.uncertainAt + HEAL_MS - now());
      } else {
        pending.delete(id);
        deps.forget(id);
      }
    } else {
      cur.failures += 1;
      schedule(id, backoffMs(cur.failures));
    }
    report();
  };

  const schedule = (id: string, ms: number) => {
    const p = pending.get(id);
    if (!p) return;
    if (p.timer) deps.clearTimer(p.timer);
    p.timer = deps.setTimer(() => void send(id), Math.max(0, ms));
  };

  return {
    /** record a change: kept on the device at once, sent after a short per-question debounce */
    save(mockQuestionId: string, answer: AnswerPayload) {
      if (closed) return;
      deps.keep(mockQuestionId, answer);
      // updated IN PLACE: a request in flight holds this entry and clears its inFlight flag when it returns (R1)
      const prev = pending.get(mockQuestionId);
      if (prev) {
        prev.answer = answer;
        prev.version = ++version;
        prev.healing = false;
      } else {
        pending.set(mockQuestionId, { answer, version: ++version, failures: 0, timer: null, inFlight: false, uncertainAt: null, healing: false });
      }
      if (!blocked) schedule(mockQuestionId, DEBOUNCE_MS);
      report();
    },
    /** network came back / page loaded with unconfirmed answers: send everything now */
    flushAll() {
      if (!blocked) for (const id of pending.keys()) schedule(id, 0);
      report();
    },
    /** R2: signed in again — send everything kept while paused */
    resume() {
      if (!blocked || closed) return;
      blocked = null;
      for (const id of pending.keys()) schedule(id, 0);
      report();
    },
    /** R2: a request outside the engine (submit, device-queue flush, state check) found the session gone */
    block(kind: "auth" | "account") {
      if (closed) return;
      blocked = kind;
      pending.forEach((x) => deps.clearTimer(x.timer));
      report();
    },
    pendingCount: () => [...pending.values()].filter((p) => !p.healing).length,
    /** MOCK-RULES-1 P1: saves on the wire right now — submit waits for them (lib/assessment/submit-flush.ts) */
    inFlightCount: () => [...pending.values()].filter((p) => p.inFlight).length,
    status,
    isClosed: () => closed,
    blockedReason: () => blocked,
  };
}

/** Resume (R7): answers kept on the device but never confirmed are newer than the server copy — they win. */
export function mergePending<T extends AnswerPayload>(server: Record<string, T>, local: Array<{ mockQuestionId: string } & AnswerPayload>, knownIds: Set<string>): Record<string, AnswerPayload> {
  const out: Record<string, AnswerPayload> = { ...server };
  for (const l of local) {
    if (!knownIds.has(l.mockQuestionId)) continue; // never invent a question that is not in this attempt
    out[l.mockQuestionId] = { selectedOption: l.selectedOption, isMarkedForReview: l.isMarkedForReview, timeSpentSeconds: Math.max(l.timeSpentSeconds, server[l.mockQuestionId]?.timeSpentSeconds ?? 0) };
  }
  return out;
}
