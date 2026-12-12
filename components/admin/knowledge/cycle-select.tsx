"use client";

import { useRouter } from "next/navigation";
import { useId } from "react";
import { field } from "@/components/admin/exam-onboarding/exams-ui";

/**
 * ADMIN-UX-6: the cycle choice beside the shared exam picker. A GET form (works without JS); with JS a change navigates.
 * "Exam-wide" is the empty value. The target is always /admin/knowledge or /admin/knowledge/write (never leaves admin).
 */
export function CycleSelect({
  screen,
  examId,
  cycles,
  selected,
  extra = {},
}: {
  screen: "modules" | "write";
  examId: string;
  cycles: Array<{ id: string; year: number }>;
  selected: string | null;
  extra?: Record<string, string>;
}) {
  const router = useRouter();
  const action = screen === "write" ? "/admin/knowledge/write" : "/admin/knowledge";
  const id = useId();
  const go = (cycleId: string) => {
    const q = new URLSearchParams({ examId, ...extra });
    if (cycleId) q.set("cycleId", cycleId);
    router.push(`/admin/knowledge${screen === "write" ? "/write" : ""}?${q.toString()}`);
  };
  return (
    <form method="get" action={action} className="flex min-w-0 flex-col gap-1" data-knowledge-cycle="">
      <label htmlFor={id} className="text-caption font-medium text-cl-slate">
        Cycle
      </label>
      <input type="hidden" name="examId" value={examId} />
      {Object.entries(extra).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <select id={id} name="cycleId" className={field} value={selected ?? ""} onChange={(e) => go(e.target.value)}>
        <option value="">Exam-wide</option>
        {cycles.map((c) => (
          <option key={c.id} value={c.id}>
            {c.year} cycle
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="sr-only">
          Show
        </button>
      </noscript>
    </form>
  );
}
