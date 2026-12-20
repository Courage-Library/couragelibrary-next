"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { studioQuietAction, studioSectionTitle } from "@/components/admin/studio/studio-page";
import { passedLabel, plainCheck, type ExamPageReport, type ExamTabKey, type PlainCheck } from "@/lib/admin/exam-page";
import { ReloadButton, TabCard } from "./parts";

interface Props {
  examId: string;
  report: ExamPageReport;
  /** the viewer may open the admin-only fix targets (Coverage & launch) */
  canAdminFix: boolean;
  ai: ReactNode;
  onGo: (tab: ExamTabKey) => void;
  onReload: () => void;
  /** a Reload is re-running the server checks */
  checking: boolean;
}

/** on a phone the action sits under its text: line the two up */
const fixClass = cn(studioQuietAction, "max-sm:-ml-3");

/** ADMIN-UX-17: every check in plain words — blocking first, then worth doing, then the passed ones folded (X-09). */
export function TabOverview({ examId, report, canAdminFix, ai, onGo, onReload, checking }: Props) {
  const fixOf = (c: PlainCheck): ReactNode => {
    const label = (
      <>
        {c.action} <span aria-hidden="true">→</span>
        <span className="sr-only">: {c.title}</span>
      </>
    );
    if ("reload" in c.fix)
      return (
        <ReloadButton className={fixClass} onReload={onReload} checking={checking} data-fix="reload">
          {label}
        </ReloadButton>
      );
    if ("tab" in c.fix) {
      const tab = c.fix.tab;
      return (
        <button type="button" className={fixClass} onClick={() => onGo(tab)} data-fix={tab}>
          {label}
        </button>
      );
    }
    // an admin-only page answers staff with "not found", so staff get a sentence instead of a dead link
    if (c.fix.adminOnly && !canAdminFix) return <span className="text-body-sm text-cl-slate">An admin can do this.</span>;
    return (
      <Link href={c.fix.href(examId)} className={fixClass} data-fix="page">
        {label}
      </Link>
    );
  };
  const list = (checks: PlainCheck[], blocking: boolean) => (
    <ul className="flex flex-col gap-2">
      {checks.map((c) => (
        <li key={c.id} className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-control border px-4 py-3", blocking ? "border-danger-200 bg-danger-50" : "border-cl-line bg-cl-white")} data-check={c.id}>
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-body-sm font-semibold text-cl-charcoal">{c.title}</p>
            <p className="text-body-sm text-cl-slate">{c.hint}</p>
          </div>
          {fixOf(c)}
        </li>
      ))}
    </ul>
  );
  const blocking = report.blockingIssues.map((c) => plainCheck(c, report));
  const advice = report.warnings.map((c) => plainCheck(c, report));
  const passed = report.completedChecks.map((c) => passedLabel(c.id));

  return (
    <TabCard title={report.isActive ? "Checks" : "Ready to publish?"} description={report.isActive ? "What is done and what is worth doing next." : "The server checks these before an exam can go live."} actions={ai}>
      {blocking.length > 0 && (
        <section aria-labelledby="checks-blocking" className="flex flex-col gap-2" data-checks="blocking">
          <h3 id="checks-blocking" className={studioSectionTitle}>
            Blocking ({blocking.length})
          </h3>
          {list(blocking, true)}
        </section>
      )}
      {advice.length > 0 && (
        <section aria-labelledby="checks-advice" className="flex flex-col gap-2" data-checks="advice">
          <h3 id="checks-advice" className={studioSectionTitle}>
            Worth doing ({advice.length})
          </h3>
          {list(advice, false)}
        </section>
      )}
      {passed.length > 0 && (
        <details data-checks="passed">
          <summary className="focus-ring min-h-12 cursor-pointer rounded-badge py-3 text-body-sm text-cl-slate">
            {passed.length} check{passed.length === 1 ? "" : "s"} passed — {passed.slice(0, 3).join(", ")}
            {passed.length > 3 ? "…" : ""}
          </summary>
          <ul className="grid gap-1 text-body-sm text-cl-charcoal sm:grid-cols-2 lg:grid-cols-3">
            {passed.map((p) => (
              <li key={p} className="first-letter:uppercase">
                {p}
              </li>
            ))}
          </ul>
        </details>
      )}
    </TabCard>
  );
}
