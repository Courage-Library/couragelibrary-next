"use client";

import { useState } from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { btnSecondary, card } from "@/components/admin/exam-onboarding/exams-ui";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { docHref, moduleCounts, writeHref, type ModuleRow, type ModuleRowKind } from "@/lib/admin/knowledge-view";
import { CycleSelect } from "./cycle-select";
import { KnowledgeHeader, KnowledgePill, KnowledgeTabs, btnGhost } from "./knowledge-ui";

/**
 * ADMIN-UX-6 · screen 1 "Modules" (approved design admin-knowledge-v2): per exam — 4 numbers (Published, In progress, Not
 * started, Need a cycle), status filter chips, one row per module with ONE action: Open (a document exists), Write (opens
 * the Write tab with this exam / cycle / module chosen) or Add cycle (a cycle-only module without a cycle). No codes on
 * screen (no CORE_OVERVIEW / PROMPT_READY / module keys). Read only: the rows come from getExamWorkspace (unchanged).
 */
type Filter = "all" | ModuleRowKind;

export function KnowledgeModules({
  pickerExams,
  examId,
  examSlug,
  cycles,
  cycleId,
  cycleYear,
  rows,
  queueCount,
  loadError,
}: {
  pickerExams: PickerExam[];
  examId: string | null;
  examSlug: string | null;
  cycles: Array<{ id: string; year: number }>;
  cycleId: string | null;
  cycleYear: number | null;
  rows: ModuleRow[];
  queueCount: number;
  loadError: string | null;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const n = moduleCounts(rows);
  const shown = filter === "all" ? rows : rows.filter((r) => r.kind === filter);
  const chips: Array<{ key: Filter; label: string; count: number }> = [
    { key: "all", label: "All", count: n.all },
    { key: "notStarted", label: "Not started", count: n.notStarted },
    { key: "progress", label: "In progress", count: n.progress },
    { key: "published", label: "Published", count: n.published },
    { key: "needsCycle", label: "Needs cycle", count: n.needsCycle },
  ];
  const addCycleHref = examSlug ? `/admin/exams/cycles?category=${encodeURIComponent(examSlug)}` : "/admin/exams/cycles";

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-10" data-knowledge-screen="modules">
      <KnowledgeTabs current="modules" queueCount={queueCount} />
      <KnowledgeHeader title="Knowledge" lead={`Exam guides students read: overview, eligibility, pattern, salary and more — ${n.all || 24} per exam.`}>
        {examId && (
          <>
            <div className="min-w-0 max-w-full" data-knowledge-picker="">
              <ExamPicker exams={pickerExams} selectedId={examId} action="/admin/knowledge" param="examId" />
            </div>
            <CycleSelect screen="modules" examId={examId} cycles={cycles} selected={cycleId} />
          </>
        )}
      </KnowledgeHeader>

      {loadError && (
        <p role="alert" className="rounded-control border border-danger-200 bg-danger-50 px-4 py-3 text-body-sm text-danger-800">
          {loadError}
        </p>
      )}

      {!examId ? (
        <div className={cn(card, "p-6")}>
          <h2 className="text-h3 font-semibold text-cl-charcoal">No exams yet</h2>
          <p className="mt-1 text-body-sm text-cl-slate">Add an exam first; its guides appear here.</p>
        </div>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-2 gap-2.5 md:grid-cols-4" data-knowledge-strip="">
            {[
              { n: n.published, l: "Published" },
              { n: n.progress, l: "In progress" },
              { n: n.notStarted, l: "Not started" },
              { n: n.needsCycle, l: cycleYear ? `Need a ${cycleYear} cycle` : "Need a cycle" },
            ].map((s) => (
              <div key={s.l} className={cn(card, "px-3.5 py-3")}>
                <p className="font-heading text-h2 font-light tabular-nums text-cl-charcoal">{s.n}</p>
                <p className="text-caption text-cl-slate">{s.l}</p>
              </div>
            ))}
          </div>

          <div className={cn(card, "min-w-0 overflow-hidden")}>
            <div className="flex flex-wrap gap-2 border-b border-cl-line px-4 py-3" role="group" aria-label="Filter modules" data-knowledge-filters="">
              {chips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={filter === c.key}
                  onClick={() => setFilter(c.key)}
                  className={cn(
                    "focus-ring inline-flex min-h-12 items-center rounded-full border px-3 text-caption font-semibold transition-colors duration-120",
                    filter === c.key ? "border-cl-charcoal bg-cl-charcoal text-cl-white" : "border-cl-line text-cl-slate hover:bg-cl-cloud",
                  )}
                >
                  {c.label} · {c.count}
                </button>
              ))}
            </div>
            {/* phone (< md): each row stacks as a card (module, then status · applies to · updated, then the action) */}
            <div className="md:overflow-x-auto">
              <table className="w-full border-collapse text-body-sm max-md:block md:min-w-[640px]" data-knowledge-modules="">
                <thead className="max-md:hidden">
                  <tr className="text-left text-caption uppercase tracking-wide text-cl-slate">
                    <th className="px-4 py-2.5 font-medium">Module</th>
                    <th className="px-4 py-2.5 font-medium">Applies to</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Updated</th>
                    <th className="px-4 py-2.5">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="max-md:block">
                  {shown.map((r) => (
                    <tr key={r.key} className="border-t border-cl-line max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3" data-module-row={r.kind}>
                      <td className="px-4 py-2.5 text-cl-charcoal max-md:basis-full max-md:p-0 max-md:font-semibold">{r.title}</td>
                      <td className="px-4 py-2.5 text-cl-slate max-md:order-2 max-md:p-0 max-md:text-caption">{r.appliesTo}</td>
                      <td className="px-4 py-2.5 max-md:order-1 max-md:p-0">
                        <KnowledgePill kind={r.chip}>{r.label}</KnowledgePill>
                      </td>
                      <td className="px-4 py-2.5 text-cl-slate max-md:order-3 max-md:p-0 max-md:text-caption">{r.updated}</td>
                      <td className="px-4 py-2.5 text-right max-md:order-4 max-md:basis-full max-md:p-0 max-md:pt-1 max-md:text-left">
                        {r.action === "open" && r.versionId && (
                          <Link href={docHref(r.versionId)} className={btnSecondary} data-module-action="open">
                            Open<span className="sr-only"> {r.title}</span>
                          </Link>
                        )}
                        {r.action === "write" && (
                          <Link href={writeHref({ examId, cycleId, moduleKey: r.key })} className={btnSecondary} data-module-action="write">
                            Write<span className="sr-only"> {r.title}</span>
                          </Link>
                        )}
                        {r.action === "addCycle" && (
                          <Link href={addCycleHref} className={btnGhost} data-module-action="add-cycle">
                            Add cycle
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && (
                    <tr className="max-md:block">
                      <td colSpan={5} className="px-4 py-6 text-center text-cl-slate max-md:block">
                        No modules with this status.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
