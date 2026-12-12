"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * ADMIN-UX-2: the exam picker. With JavaScript the page follows the select at once (no separate show button);
 * without it, the same GET form submits through the <noscript> button. Read-only: it only changes ?exam=.
 */
export function ExamPicker({ exams, selectedId }: { exams: Array<{ id: string; title: string; isActive: boolean }>; selectedId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <form method="get" action="/admin/syllabus" className="flex w-full flex-col gap-1.5 sm:w-auto" data-exam-picker="" aria-busy={pending || undefined}>
      <label htmlFor="syllabus-exam" className="text-caption font-medium text-cl-slate">
        Exam
      </label>
      <div className="flex gap-2">
        <select
          key={selectedId}
          id="syllabus-exam"
          name="exam"
          defaultValue={selectedId}
          onChange={(e) => {
            const id = e.target.value;
            start(() => router.push(`/admin/syllabus?exam=${encodeURIComponent(id)}`));
          }}
          className="focus-ring h-12 w-full rounded-control border border-cl-line bg-cl-white px-3 text-body font-medium text-cl-charcoal sm:w-64"
        >
          {exams.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
              {e.isActive ? "" : " (inactive)"}
            </option>
          ))}
        </select>
        <noscript>
          <button type="submit" className="focus-ring h-12 rounded-control border border-cl-line bg-cl-white px-4 text-body font-medium text-cl-charcoal">
            Show
          </button>
        </noscript>
      </div>
    </form>
  );
}
