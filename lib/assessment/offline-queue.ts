/**
 * Offline answer queue manager for resilient mock test taking.
 * Stores pending answers in localStorage and syncs with the server when online.
 * RESIL-MOCK: every request has a time limit (R4); 401 / 404 (signed out / another account) stop the round and keep
 * every answer (R2); an answer the server refuses because the attempt is closed (409) leaves the queue but is kept in a
 * separate "not received" list, so the result page can tell the student exactly which answers were not counted (R7).
 */
import { SAVE_TIMEOUT_MS, fetchWithTimeout } from "@/lib/assessment/fetch-timeout";

export interface QueuedAnswer {
  mockQuestionId: string;
  selectedOption: string | null;
  isMarkedForReview: boolean;
  timeSpentSeconds: number;
  timestamp: number;
}

const getQueueKey = (attemptId: string) => `cl_mock_queue_${attemptId}`;
/** R7: answers the server refused because the attempt was closed (time over / submitted) — never re-sent, only reported */
const getUnsentKey = (attemptId: string) => `cl_mock_unsent_${attemptId}`;

export type FlushOptions = { onBlocked?: (kind: "auth" | "account") => void };

export const OfflineAnswerQueue = {
  /**
   * Enqueues or updates an answer locally.
   */
  enqueue(
    attemptId: string,
    mockQuestionId: string,
    selectedOption: string | null,
    isMarkedForReview: boolean,
    timeSpentSeconds: number
  ): void {
    if (typeof window === "undefined") return;

    try {
      const key = getQueueKey(attemptId);
      const raw = localStorage.getItem(key);
      const queue: Record<string, QueuedAnswer> = raw ? JSON.parse(raw) : {};

      queue[mockQuestionId] = {
        mockQuestionId,
        selectedOption,
        isMarkedForReview,
        timeSpentSeconds,
        timestamp: Date.now(),
      };

      localStorage.setItem(key, JSON.stringify(queue));
    } catch {
      // Storage unavailable or full — fallback safely
    }
  },

  /**
   * Removes a successfully synced answer from the local queue.
   */
  dequeue(attemptId: string, mockQuestionId: string): void {
    if (typeof window === "undefined") return;

    try {
      const key = getQueueKey(attemptId);
      const raw = localStorage.getItem(key);
      if (!raw) return;

      const queue: Record<string, QueuedAnswer> = JSON.parse(raw);
      delete queue[mockQuestionId];

      if (Object.keys(queue).length === 0) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(queue));
      }
    } catch {
      // Safe ignore
    }
  },

  /**
   * Retrieves all pending answers from local queue.
   */
  getPending(attemptId: string): QueuedAnswer[] {
    if (typeof window === "undefined") return [];

    try {
      const key = getQueueKey(attemptId);
      const raw = localStorage.getItem(key);
      if (!raw) return [];

      const queue: Record<string, QueuedAnswer> = JSON.parse(raw);
      return Object.values(queue);
    } catch {
      return [];
    }
  },

  /**
   * Clears the entire queue for an attempt (after full sync or final submit).
   */
  clear(attemptId: string): void {
    if (typeof window === "undefined") return;

    try {
      localStorage.removeItem(getQueueKey(attemptId));
    } catch {
      // Safe ignore
    }
  },

  /** R7: an answer the server refused because the attempt is closed — kept only to be reported, never re-sent */
  markUnsent(attemptId: string, item: QueuedAnswer): void {
    if (typeof window === "undefined") return;
    try {
      const key = getUnsentKey(attemptId);
      const raw = localStorage.getItem(key);
      const list: Record<string, QueuedAnswer> = raw ? JSON.parse(raw) : {};
      list[item.mockQuestionId] = item;
      localStorage.setItem(key, JSON.stringify(list));
    } catch {
      // Storage unavailable — the queue copy is gone; nothing more can be reported for this answer
    }
  },

  getUnsent(attemptId: string): QueuedAnswer[] {
    if (typeof window === "undefined") return [];
    try {
      const raw = localStorage.getItem(getUnsentKey(attemptId));
      return raw ? Object.values(JSON.parse(raw) as Record<string, QueuedAnswer>) : [];
    } catch {
      return [];
    }
  },

  /** R7: everything this device still holds for the attempt (unconfirmed + refused), the newest copy per question */
  getAllLocal(attemptId: string): QueuedAnswer[] {
    const byId = new Map<string, QueuedAnswer>();
    for (const a of [...this.getUnsent(attemptId), ...this.getPending(attemptId)]) {
      const prev = byId.get(a.mockQuestionId);
      if (!prev || (a.timestamp ?? 0) >= (prev.timestamp ?? 0)) byId.set(a.mockQuestionId, a);
    }
    return [...byId.values()];
  },

  /** R7: after the result page has told the student, the device copies of a CLOSED attempt are removed */
  clearAll(attemptId: string): void {
    if (typeof window === "undefined") return;
    try {
      localStorage.removeItem(getQueueKey(attemptId));
      localStorage.removeItem(getUnsentKey(attemptId));
    } catch {
      // Safe ignore
    }
  },

  /**
   * Flushes all pending answers to the server.
   */
  async flush(attemptId: string, opts: FlushOptions = {}): Promise<number> {
    const pending = this.getPending(attemptId);
    if (pending.length === 0) return 0;

    let syncedCount = 0;

    for (const item of pending) {
      try {
        const res = await fetchWithTimeout(
          "/api/assessment/save-answer",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              attemptId,
              mockQuestionId: item.mockQuestionId,
              selectedOption: item.selectedOption,
              isMarkedForReview: item.isMarkedForReview,
              timeSpentSeconds: item.timeSpentSeconds,
            }),
          },
          SAVE_TIMEOUT_MS,
        );

        // F3 (R7): synced ONLY when the server confirms ({ success: true }); 409 = the attempt is closed (nothing
        // more can be saved — moved to the "not received" list for the result page, R7); 401 / 404 = signed out /
        // another account: stop, keep everything (R2); anything else stays queued for the next flush
        const body = res.ok ? ((await res.json().catch(() => null)) as { success?: unknown } | null) : null;
        if (res.ok && body && body.success === true) {
          this.dequeue(attemptId, item.mockQuestionId);
          syncedCount++;
        } else if (res.status === 409) {
          this.markUnsent(attemptId, item);
          this.dequeue(attemptId, item.mockQuestionId);
        } else if (res.status === 401 || res.status === 404) {
          opts.onBlocked?.(res.status === 401 ? "auth" : "account");
          break;
        }
      } catch {
        // Still offline, timed out or failed — leave in queue for next flush attempt
        break;
      }
    }

    return syncedCount;
  },
};
