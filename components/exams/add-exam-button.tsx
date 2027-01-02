"use client";

/**
 * F1: "Add to my exams" — the goal action (app/mock-tests/actions addUserExamGoalAction; F1-a: existing cycle only, max 3). The amber
 * primary of the exam page in the "signed in, not following" state. Shows fixed copy only (the action never returns
 * database text).
 * ROUTE-HEADROOM-1 (owner D1, 2 Jan 2027): the pill's classes arrive from the server (exam-home.tsx resolves the primary
 * pill there), so this island ships no class merger. The button is the same one PillButton draws.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { EXAM_PAGE } from "@/content/exam-page";
import { addUserExamGoalAction } from "@/app/(site)/mock-tests/actions";

export function AddExamButton({ examId, label, className }: { examId: string; label: string; className: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        className={className}
        disabled={pending}
        aria-busy={pending}
        onClick={() =>
          start(async () => {
            // the action returns fixed copy only (F1-a): "Added…", the 3-exam limit, or a generic failure
            const r = await addUserExamGoalAction(examId).catch(() => null);
            setMsg(r?.success ? EXAM_PAGE.cta.added : (r?.error ?? EXAM_PAGE.cta.addFailed));
            if (r?.success) router.refresh();
          })
        }
      >
        {pending ? EXAM_PAGE.cta.adding : label}
      </button>
      <p role="status" aria-live="polite" className="text-body-sm text-fg-secondary">
        {msg}
      </p>
    </div>
  );
}
