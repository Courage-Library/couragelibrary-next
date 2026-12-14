"use client";

import { useState } from "react";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { btnSecondary } from "@/components/admin/exam-onboarding/exams-ui";
import { EmptyState, Facts, panelCard } from "@/components/admin/inbox/ui";
import { EXPO_FEEDBACK_COPY as F } from "@/content/expo/feedback-copy";
import { cameFrom, feedbackCsv, istStamp, originLabel, type FeedbackRowLike } from "@/lib/expo/feedback-view";

/**
 * ADMIN-UX-13 (item 151): the Feedback list + side panel — READ-ONLY (no edit, no delete). Visitors are anonymous: the rows
 * carry the visitor's answers only. "Download CSV" is drawn only when the server says the viewer is an admin
 * (canDownload); the file is built from the rows on screen (no extra read).
 */
const label = (list: ReadonlyArray<{ value: string; label: string }>, v: string | null) => (v ? (list.find((o) => o.value === v)?.label ?? v) : "Not chosen");
const LABELS = { role: (v: string) => label(F.roles, v), liked: (v: string | null) => label(F.liked, v), wouldUse: (v: string) => label(F.use, v) };

export function FeedbackList({ rows, canDownload, fileName }: { rows: FeedbackRowLike[]; canDownload: boolean; fileName: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const r = open === null ? null : rows[open];

  const download = () => {
    const blob = new Blob([`﻿${feedbackCsv(rows, LABELS)}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className={`${panelCard} overflow-hidden`} aria-labelledby="fb-list" data-feedback-list="">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cl-line px-4 py-3">
        <h2 id="fb-list" className="text-body font-semibold text-cl-charcoal">
          Responses
        </h2>
        {canDownload && rows.length > 0 && (
          <button type="button" className={btnSecondary} onClick={download} data-feedback-csv="">
            Download CSV
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState title="No feedback here">Try another date range or show all responses.</EmptyState>
      ) : (
        <ul className="divide-y divide-cl-line">
          {rows.map((row, i) => (
            <li key={i}>
              <button type="button" onClick={() => setOpen(i)} className="focus-ring flex min-h-12 w-full flex-col gap-1 px-4 py-3 text-left hover:bg-cl-cloud" data-feedback-row="">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
                  <span className="font-semibold tabular-nums text-cl-charcoal">{row.rating} / 5</span>
                  <span className="text-cl-charcoal">{LABELS.role(row.visitor_role)}</span>
                  <span className="text-cl-slate">{cameFrom(row.ref)}</span>
                  <span className="ml-auto text-caption text-cl-slate">{istStamp(row.created_at)}</span>
                </span>
                <span className={`line-clamp-2 text-body-sm ${row.comment ? "text-cl-charcoal" : "text-cl-slate"}`}>{row.comment ?? "No comment"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <StudioDrawer open={r !== null} onClose={() => setOpen(null)} title="Response" subtitle={r ? `${istStamp(r.created_at)} · India time` : undefined}>
        {r && (
          <div className="flex flex-col gap-4" data-feedback-panel="">
            <Facts
              rows={[
                ["Rating", `${r.rating} / 5`],
                ["Role", LABELS.role(r.visitor_role)],
                ["Impressed most by", LABELS.liked(r.liked)],
                ["Would use it", LABELS.wouldUse(r.would_use)],
                ["Source", originLabel(r.source)],
                ["Came from", cameFrom(r.ref)],
              ]}
            />
            <div className="flex flex-col gap-1">
              <h3 className="text-body-sm font-medium text-cl-slate">Comment</h3>
              <p className="whitespace-pre-wrap break-words rounded-control bg-cl-cloud p-3 text-body-sm text-cl-charcoal">{r.comment ?? "No comment"}</p>
            </div>
            <p className="text-caption text-cl-slate">Visitors are anonymous. Read-only.</p>
          </div>
        )}
      </StudioDrawer>
    </section>
  );
}
