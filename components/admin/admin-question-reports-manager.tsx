"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnswerKeyUnavailableNotice } from "@/components/questions/answer-key-notice";
import { StatusChip } from "@/components/admin/status-chip";
import { InboxLayout } from "@/components/admin/inbox/inbox-layout";
import { InlineConfirm } from "@/components/admin/inbox/inline-confirm";
import { PanelSection } from "@/components/admin/inbox/ui";
import { btnSecondary, field } from "@/components/admin/exam-onboarding/exams-ui";
import { chipOf, DISMISS_REASON_MIN, issueLabel, type WaitingCounts } from "@/lib/admin/support-inbox";
import { istStamp } from "@/lib/admin/students-view";
import { UnderlineText } from "@/components/questions/underline-text";

/**
 * F2 (#79) admin question reports — ADMIN ONLY (page + route guarded).
 * ADMIN-UX-13 (item 150): the shared inbox layout (Open · Under review · Verified · Resolved · Dismissed = REJECTED). The panel
 * shows the question with its CURRENT key beside what the student said (issue, description, suggested fix), how many
 * students reported it, a note, and Edit question / Verify… / Dismiss… (a reason is required, here AND in the route).
 * The status change goes through the SAME route (POST /api/admin/reports/update-status); no coin or moderation rule changes.
 */
export interface AdminQuestionReportItem {
  id: string;
  reporterUserId: string;
  questionId: string;
  questionVersionId: string;
  issueType: string;
  description: string;
  suggestedFix: string | null;
  status: "OPEN" | "UNDER_REVIEW" | "VERIFIED" | "RESOLVED" | "REJECTED";
  resolutionNotes: string | null;
  rewardCoinsGranted: number;
  createdAt: string;
  questionText: string;
  options: Array<{ id: string; key: string; text: string }>;
  correctOptionKey: string | null;
  explanation: string | null;
}

interface AdminQuestionReportsManagerProps {
  initialReports: AdminQuestionReportItem[];
  /** ?status= deep link (a stored status) or "ALL" */
  initialStatus?: string;
  waiting: WaitingCounts;
}

type Status = AdminQuestionReportItem["status"];

export function AdminQuestionReportsManager({ initialReports, initialStatus = "ALL", waiting }: AdminQuestionReportsManagerProps) {
  const [reports, setReports] = useState(initialReports);
  // how many students reported the same question
  const reporters = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of reports) m.set(r.questionId, (m.get(r.questionId) ?? 0) + 1);
    return m;
  }, [reports]);
  const patch = (id: string, p: Partial<AdminQuestionReportItem>) => setReports((prev) => prev.map((r) => (r.id === id ? { ...r, ...p } : r)));

  return (
    <InboxLayout
      kind="reports"
      waiting={waiting}
      items={reports}
      idOf={(r) => r.id}
      statusOf={(r) => r.status}
      searchOf={(r) => [r.questionText, r.description, r.suggestedFix, issueLabel(r.issueType)]}
      searchLabel="Search question or report"
      initialChip={initialStatus === "ALL" ? undefined : chipOf("reports", initialStatus)?.key}
      renderRow={(r) => (
        <>
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-cl-charcoal">{issueLabel(r.issueType)}</span>
            <span className="flex items-center gap-2 text-caption text-cl-slate">
              {(reporters.get(r.questionId) ?? 1) > 1 && <span data-reporter-count="">{reporters.get(r.questionId)} reports</span>}
              <StatusChip status={r.status} />
              {istStamp(r.createdAt)}
            </span>
          </span>
          <span className="line-clamp-2 text-body-sm text-cl-charcoal"><UnderlineText text={r.questionText || "No question text available"} /></span>
        </>
      )}
      panelTitle={(r) => issueLabel(r.issueType)}
      panelSubtitle={(r) => (
        <span className="flex items-center gap-2">
          {istStamp(r.createdAt)} <StatusChip status={r.status} />
        </span>
      )}
      renderPanel={(r) => <ReportPanel key={r.id} activeReport={r} reporterCount={reporters.get(r.questionId) ?? 1} onSaved={(p) => patch(r.id, p)} />}
    />
  );
}

function ReportPanel({ activeReport, reporterCount, onSaved }: { activeReport: AdminQuestionReportItem; reporterCount: number; onSaved: (p: Partial<AdminQuestionReportItem>) => void }) {
  const router = useRouter();
  const [note, setNote] = useState(activeReport.resolutionNotes ?? "");
  const [msg, setMsg] = useState<string | null>(null);

  const send = async (status: Status, notes: string): Promise<string | null> => {
    setMsg(null);
    try {
      const res = await fetch("/api/admin/reports/update-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId: activeReport.id, status, resolutionNotes: notes }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        onSaved({ status, resolutionNotes: notes });
        setMsg("Saved.");
        router.refresh();
        return null;
      }
      return data.error || "The status could not be saved. Nothing was changed.";
    } catch {
      return "The server could not be reached. Nothing was changed.";
    }
  };
  const done = activeReport.status === "RESOLVED" || activeReport.status === "REJECTED";

  return (
    <div className="flex flex-col" data-report-panel="">
      <PanelSection title="Question and current key" data-report-question="">
        <p className="whitespace-pre-wrap rounded-control bg-cl-cloud p-3 text-body-sm text-cl-charcoal"><UnderlineText text={activeReport.questionText || "No question text available"} /></p>
        {activeReport.correctOptionKey === null && <AnswerKeyUnavailableNotice scored />}
        {activeReport.options && activeReport.options.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {activeReport.options.map((opt) => {
              const right = activeReport.correctOptionKey !== null && opt.key === activeReport.correctOptionKey;
              return (
                <li
                  key={opt.key}
                  className={right ? "flex items-center justify-between gap-2 rounded-control border border-success-600 bg-success-50 px-3 py-2 text-body-sm font-semibold text-cl-charcoal" : "flex items-center justify-between gap-2 rounded-control border border-cl-line px-3 py-2 text-body-sm text-cl-charcoal"}
                  data-current-key={right ? "" : undefined}
                >
                  <span>
                    <span className="mr-1.5 font-bold">{opt.key}</span>
                    <UnderlineText text={opt.text} />
                  </span>
                  {right && <span className="shrink-0 text-caption font-semibold text-success-800">Current key</span>}
                </li>
              );
            })}
          </ul>
        )}
        {activeReport.questionId && (
          <Link href={`/admin/questions?question=${encodeURIComponent(activeReport.questionId)}`} data-open-question className={`${btnSecondary} self-start`}>
            Edit question
          </Link>
        )}
      </PanelSection>

      <PanelSection title="What the student says" data-report-student="">
        <dl className="flex flex-col gap-2 text-body-sm">
          <div>
            <dt className="text-cl-slate">Problem</dt>
            <dd className="font-medium text-cl-charcoal">{issueLabel(activeReport.issueType)}</dd>
          </div>
          <div>
            <dt className="text-cl-slate">Description</dt>
            <dd className="whitespace-pre-wrap text-cl-charcoal">{activeReport.description || "No description"}</dd>
          </div>
          <div>
            <dt className="text-cl-slate">Suggested fix</dt>
            <dd className="whitespace-pre-wrap text-cl-charcoal">{activeReport.suggestedFix || "None given"}</dd>
          </div>
          <div>
            <dt className="text-cl-slate">Reported by</dt>
            <dd className="text-cl-charcoal" data-reporter-count="">
              {reporterCount} {reporterCount === 1 ? "student" : "students"}
            </dd>
          </div>
        </dl>
      </PanelSection>

      <PanelSection title="Decision" data-report-actions="">
        <div className="flex flex-col gap-1">
          <label htmlFor={`rn-${activeReport.id}`} className="text-body-sm font-medium text-cl-charcoal">
            Note (optional)
          </label>
          <textarea id={`rn-${activeReport.id}`} rows={3} maxLength={1000} className={`${field} h-auto py-2`} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {done ? (
          <p className="text-body-sm text-cl-slate">This report is {activeReport.status === "REJECTED" ? "dismissed" : "resolved"}{activeReport.resolutionNotes ? `: ${activeReport.resolutionNotes}` : "."}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {activeReport.status !== "VERIFIED" ? (
              <InlineConfirm trigger="Verify…" title="Mark this report as verified?" confirmLabel="Verify report" onConfirm={() => send("VERIFIED", note.trim())} data-report-verify="">
                The student was right. Fix the question with Edit question, then mark the report resolved.
              </InlineConfirm>
            ) : (
              <InlineConfirm trigger="Mark resolved…" title="Mark this report as resolved?" confirmLabel="Mark resolved" onConfirm={() => send("RESOLVED", note.trim())} data-report-resolve="">
                Use this once the question has been fixed.
              </InlineConfirm>
            )}
            <InlineConfirm
              trigger="Dismiss…"
              title="Dismiss this report?"
              confirmLabel="Dismiss report"
              tone="danger"
              reason={{ label: "Why is it dismissed?", min: DISMISS_REASON_MIN }}
              onConfirm={(reason) => send("REJECTED", reason)}
              data-report-dismiss=""
            >
              The question stays as it is.
            </InlineConfirm>
          </div>
        )}
        {msg && (
          <p role="status" className="text-body-sm text-cl-slate">
            {msg}
          </p>
        )}
      </PanelSection>
    </div>
  );
}
