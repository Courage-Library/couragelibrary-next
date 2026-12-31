"use client";

import { useEffect, useState } from "react";
import { answersNotReceived, notReceivedMessage, type LocalAnswer, type ServerAnswer } from "@/lib/assessment/not-received";

/**
 * RESIL-MOCK R7 (owner D3) — on the result page: answers this device still holds that the server did not receive before
 * the time limit were NOT counted, and the student is told exactly which (question numbers) and how many. The server's
 * stored answers decide (GET /api/assessment/attempt-state?answers=1); the device clock is never used. A device copy the
 * server already has (only the reply was lost) is not reported. Once the attempt is closed the device copies are removed,
 * so the notice is shown once. Nothing on this device → nothing is fetched and nothing is shown.
 * Reads the device copies straight from the same localStorage keys as OfflineAnswerQueue (cl_mock_queue_ / cl_mock_unsent_)
 * so the result page does not load the queue's send code (ROUTE-JS-BUDGET).
 */
const KEYS = (id: string) => [`cl_mock_queue_${id}`, `cl_mock_unsent_${id}`];

function deviceCopies(attemptId: string): LocalAnswer[] {
  const byId = new Map<string, LocalAnswer & { timestamp?: number }>();
  for (const key of KEYS(attemptId)) {
    try {
      const raw = localStorage.getItem(key);
      for (const a of Object.values((raw ? JSON.parse(raw) : {}) as Record<string, LocalAnswer & { timestamp?: number }>)) {
        const prev = byId.get(a.mockQuestionId);
        if (!prev || (a.timestamp ?? 0) >= (prev.timestamp ?? 0)) byId.set(a.mockQuestionId, a);
      }
    } catch {
      // storage unavailable / unreadable: nothing to report from it
    }
  }
  return [...byId.values()];
}

export function UnsentAnswersNotice({ attemptId }: { attemptId: string }) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    const local = deviceCopies(attemptId);
    if (local.length === 0) return;
    let live = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10_000); // R4: the same 10 s limit as the player's state check
    fetch(`/api/assessment/attempt-state?attemptId=${encodeURIComponent(attemptId)}&answers=1`, { cache: "no-store", signal: ctl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { success?: boolean; status?: string; answers?: Record<string, ServerAnswer>; orders?: Record<string, number> } | null) => {
        // signed out / unreachable / still in progress: the device copies stay; the next visit tries again
        if (!data || data.success !== true || data.status === "in_progress" || !data.answers || !data.orders) return;
        const numbers = answersNotReceived(local, data.answers, data.orders);
        if (live && numbers.length > 0) setMessage(notReceivedMessage(numbers));
        for (const key of KEYS(attemptId)) localStorage.removeItem(key);
      })
      .catch(() => undefined)
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
    };
  }, [attemptId]);

  if (!message) return null;
  // UI-2 (owner D6 + D11): the mockup's "answers did not reach us" banner in the neutral colours (never orange); the slate
  // rule on the left marks it as the one thing to read first; the words are unchanged
  return (
    <div role="status" data-unsent-notice="" style={{ borderLeft: "4px solid var(--color-cl-slate)" }} className="mx-auto mb-4 max-w-3xl rounded-xl border border-cl-line bg-cl-cloud px-4 py-3 text-body-sm font-medium text-cl-charcoal">
      {message}
    </div>
  );
}
