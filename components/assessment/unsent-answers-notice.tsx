"use client";

import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { OfflineAnswerQueue } from "@/lib/assessment/offline-queue";
import { STATE_TIMEOUT_MS, fetchWithTimeout } from "@/lib/assessment/fetch-timeout";
import { answersNotReceived, notReceivedMessage, type ServerAnswer } from "@/lib/assessment/not-received";

/**
 * RESIL-MOCK R7 (owner D3) — on the result page: answers this device still holds that the server did not receive before
 * the time limit were NOT counted, and the student is told exactly which (question numbers) and how many. The server's
 * stored answers decide (GET /api/assessment/attempt-state?answers=1); the device clock is never used. A device copy the
 * server already has (only the reply was lost) is not reported. Once the attempt is closed the device copies are removed,
 * so the notice is shown once. Nothing on this device → nothing is fetched and nothing is shown.
 */
export function UnsentAnswersNotice({ attemptId }: { attemptId: string }) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    const local = OfflineAnswerQueue.getAllLocal(attemptId);
    if (local.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithTimeout(`/api/assessment/attempt-state?attemptId=${encodeURIComponent(attemptId)}&answers=1`, { method: "GET", cache: "no-store" }, STATE_TIMEOUT_MS);
        if (!res.ok) return; // signed out / not reachable: the device copies stay; the next visit tries again
        const data = (await res.json().catch(() => null)) as { success?: boolean; status?: string; answers?: Record<string, ServerAnswer>; orders?: Record<string, number> } | null;
        if (!data || data.success !== true || data.status === "in_progress" || !data.answers || !data.orders) return;
        const numbers = answersNotReceived(local, data.answers, data.orders);
        if (!cancelled && numbers.length > 0) setMessage(notReceivedMessage(numbers));
        OfflineAnswerQueue.clearAll(attemptId);
      } catch {
        // offline / timed out: the device copies stay; the next visit tries again
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attemptId]);

  if (!message) return null;
  return (
    <div role="status" data-unsent-notice="" className="mx-auto mb-4 flex max-w-3xl items-start gap-2 rounded-xl border border-cl-line bg-cl-cloud px-4 py-3 text-body-sm font-medium text-cl-charcoal">
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
