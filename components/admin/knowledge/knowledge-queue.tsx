"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { btnSecondary, card } from "@/components/admin/exam-onboarding/exams-ui";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { discardDraftVersionAction } from "@/actions/admin-exam-knowledge.actions";
import { QUEUE_FILTERS, STAGE_CHIP, STAGE_LABEL, authorLabel, canDeleteDraft, docHref, docStage, istDateTime, queueKind, type QueueFilter } from "@/lib/admin/knowledge-view";
import { KnowledgePill, KnowledgeTabs, Notice } from "./knowledge-ui";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";
import { QueueRowMenu } from "./queue-row-menu";

/**
 * ADMIN-UX-6 · screen 3 "Queue": everything not yet published, across all exams (the old Drafts tab + Review Workbench
 * list). Status filter chips, an "All exams" picker, one row per version: Open + ⋯. "Delete draft…" lives ONLY in ⋯, ONLY
 * for drafts, and ALWAYS goes through the confirm; it calls the same discardDraftVersionAction (guarded; the service
 * refuses anything that is not a draft). Times in India time ("13 Dec, 08:21").
 */
export interface QueueItem {
  id: string;
  versionNumber: number;
  reviewStatus: string;
  isPublished: boolean;
  /** APPROVED with a built preview → "Ready to publish" */
  hasCompiledMdx: boolean;
  authorType: string | null;
  updatedAt: string;
  title: string;
  examName: string;
}

export function KnowledgeQueue({ items, pickerExams, examFilter }: { items: QueueItem[]; pickerExams: PickerExam[]; examFilter: string }) {
  const router = useRouter();
  const [filter, setFilter] = useState<QueueFilter>("ALL");
  const [confirm, setConfirm] = useState<QueueItem | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const rows = items.map((i) => ({ ...i, stage: docStage({ review_status: i.reviewStatus, is_published: i.isPublished, hasCompiledMdx: i.hasCompiledMdx }) }));
  const count = (k: QueueFilter) => (k === "ALL" ? rows.length : rows.filter((r) => queueKind(r.stage) === k).length);
  const shown = filter === "ALL" ? rows : rows.filter((r) => queueKind(r.stage) === filter);

  const remove = () =>
    start(async () => {
      if (!confirm) return;
      setMessage(null);
      const target = confirm;
      const res = await discardDraftVersionAction(target.id);
      setConfirm(null);
      if (res.success) {
        setMessage({ kind: "ok", text: `Draft v${target.versionNumber} of “${target.title}” was deleted.` });
        router.refresh();
      } else setMessage({ kind: "error", text: actionErrorMessage(res, "The draft could not be deleted.") });
    });

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-10" data-knowledge-screen="queue">
      <KnowledgeTabs current="queue" queueCount={items.length} />
      <StudioPageHeader title="Queue" description="Everything not yet published, across all exams." />
      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      <div className={cn(card, "min-w-0 overflow-hidden")}>
        <div className="flex flex-wrap items-center gap-2 border-b border-cl-line px-4 py-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status" data-queue-filters="">
            {QUEUE_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cn(
                  "focus-ring inline-flex min-h-12 items-center rounded-full border px-3 text-caption font-semibold transition-colors duration-120",
                  filter === f.key ? "border-cl-charcoal bg-cl-charcoal text-cl-white" : "border-cl-line text-cl-slate hover:bg-cl-cloud",
                )}
              >
                {f.label} · {count(f.key)}
              </button>
            ))}
          </div>
          <div className="min-w-0 sm:ml-auto" data-queue-exam="">
            <ExamPicker exams={pickerExams} selectedId={examFilter} action="/admin/knowledge/queue" param="examId" allowAll={{ value: "", label: "All exams" }} hideTag label="Exam" />
          </div>
        </div>
        {/* phone (< md): each row stacks as a card (title, then status · version · from · updated, then actions) — no sideways scroll */}
        <div className="md:overflow-x-auto">
          <table className="w-full border-collapse text-body-sm max-md:block md:min-w-[720px]" data-knowledge-queue="">
            <thead className="max-md:hidden">
              <tr className="text-left text-caption text-cl-slate">
                <th className="px-4 py-2.5 font-medium">Guide</th>
                <th className="px-4 py-2.5 font-medium">Version</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">From</th>
                <th className="px-4 py-2.5 font-medium">Updated</th>
                <th className="px-4 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {shown.map((r) => (
                <tr key={r.id} className="border-t border-cl-line max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3" data-queue-row={queueKind(r.stage)}>
                  <td className="px-4 py-2.5 max-md:basis-full max-md:p-0">
                    <b className="font-semibold text-cl-charcoal">{r.title}</b>
                    <span className="block text-caption text-cl-slate">{r.examName}</span>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums max-md:order-2 max-md:p-0 max-md:text-caption max-md:text-cl-slate">v{r.versionNumber}</td>
                  <td className="px-4 py-2.5 max-md:order-1 max-md:p-0">
                    <KnowledgePill kind={STAGE_CHIP[r.stage]}>{STAGE_LABEL[r.stage]}</KnowledgePill>
                  </td>
                  <td className="px-4 py-2.5 text-cl-slate max-md:order-3 max-md:p-0 max-md:text-caption">{authorLabel(r.authorType)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-cl-slate max-md:order-4 max-md:p-0 max-md:text-caption">{istDateTime(r.updatedAt)}</td>
                  <td className="px-4 py-2.5 max-md:order-5 max-md:basis-full max-md:p-0 max-md:pt-1">
                    <div className="flex items-center justify-end gap-1.5 max-md:justify-start">
                      <Link href={docHref(r.id)} className={btnSecondary}>
                        Open<span className="sr-only"> {r.title}</span>
                      </Link>
                      <QueueRowMenu id={r.id} title={`${r.title} v${r.versionNumber}`} openHref={docHref(r.id)} onDelete={canDeleteDraft(r.reviewStatus, r.isPublished) ? () => setConfirm(r) : null} />
                    </div>
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr className="max-md:block">
                  <td colSpan={6} className="px-4 py-6 text-center text-cl-slate max-md:block">
                    Nothing here.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog
        open={confirm !== null}
        onOpenChange={(o) => {
          if (!o && !pending) setConfirm(null);
        }}
        variant="sheet"
        title={confirm ? `Delete draft v${confirm.versionNumber}?` : "Delete draft?"}
        description={confirm ? `“${confirm.title}” (${confirm.examName}). The draft is removed; published versions are not touched. This cannot be undone.` : undefined}
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end" data-queue-delete-confirm="">
          <button type="button" className={btnSecondary} onClick={() => setConfirm(null)} disabled={pending}>
            Cancel
          </button>
          <button
            type="button"
            className={cn(btnSecondary, "border-danger-200 text-danger-700 hover:bg-danger-50")}
            onClick={remove}
            disabled={pending}
            aria-busy={pending}
            data-queue-delete-yes=""
          >
            {pending ? "Deleting…" : "Delete draft"}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
