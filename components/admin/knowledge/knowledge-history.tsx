"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { btnSecondary, card, field } from "@/components/admin/exam-onboarding/exams-ui";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { compareDocVersionsAction } from "@/actions/admin-exam-knowledge.actions";
import type { ExamDocDiffItem, ExamDocDiffResult, ExamDocVersionHistoryItem } from "@/types/exam-knowledge";
import { STAGE_CHIP, STAGE_LABEL, authorLabel, docHref, docStage, istDateTime } from "@/lib/admin/knowledge-view";
import { KnowledgePill, Notice } from "./knowledge-ui";

/**
 * ADMIN-UX-6: the History tab — every version (India time), who it came from, the reviewer's notes, and the audit hashes
 * (the ONLY place hashes are shown). "Compare" uses the same compareDocVersionsAction; the source comparison now matches
 * each source once (bug fix in exam-knowledge-diff.service), so a version compared with itself shows no changes.
 * All text is rendered as text (React escapes it); nothing here is a link except the version pages.
 */
export function KnowledgeHistory({ versions, currentId }: { versions: ExamDocVersionHistoryItem[]; currentId: string }) {
  const uid = useId();
  const oldest = versions[versions.length - 1]?.id ?? currentId;
  const [a, setA] = useState(versions.length > 1 ? oldest : currentId);
  const [b, setB] = useState(currentId);
  const [diff, setDiff] = useState<ExamDocDiffResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const compare = async () => {
    setBusy(true);
    setError(null);
    setDiff(null);
    try {
      const res = await compareDocVersionsAction({ versionIdA: a, versionIdB: b });
      if (res.success && res.diff) setDiff(res.diff);
      else setError(actionErrorMessage(res, "The versions could not be compared."));
    } catch {
      setError("The versions could not be compared.");
    } finally {
      setBusy(false);
    }
  };

  const changes: ExamDocDiffItem[] = diff
    ? [
        ...diff.metadataChanges,
        ...diff.sectionChanges.flatMap((s) => (s.changeType === "UNCHANGED" ? [] : [{ id: s.sectionKey, field: "section", label: `Section: ${s.heading || s.sectionKey}`, category: "SECTION" as const, changeType: s.changeType }])),
        ...diff.faqChanges,
        ...diff.sourceChanges,
        ...diff.tableChanges,
      ]
    : [];

  return (
    <div className="flex min-w-0 flex-col gap-4" data-knowledge-history="">
      <ol className="flex min-w-0 flex-col gap-2">
        {versions.map((v) => {
          const stage = docStage({ review_status: v.reviewStatus, is_published: v.isPublished, hasCompiledMdx: v.hasCompiledMdx });
          return (
            <li key={v.id} className={cn(card, "flex min-w-0 flex-col gap-1.5 p-3.5", v.id === currentId && "border-cl-blue-line")} data-history-version={v.versionNumber}>
              <div className="flex flex-wrap items-center gap-2">
                <b className="tabular-nums text-cl-charcoal">v{v.versionNumber}</b>
                <KnowledgePill kind={v.isCurrentPublished ? "published" : STAGE_CHIP[stage]}>{v.presentationStatus === "SUPERSEDED" ? "Replaced" : STAGE_LABEL[stage]}</KnowledgePill>
                <span className="text-caption text-cl-slate">from {authorLabel(v.authorType)}</span>
                {v.id === currentId ? (
                  <span className="text-caption font-semibold text-cl-blue-text">This version</span>
                ) : (
                  <Link href={docHref(v.id)} className="focus-ring ml-auto rounded-badge px-2 py-1 text-caption font-semibold text-cl-blue-text hover:underline">
                    Open v{v.versionNumber}
                  </Link>
                )}
              </div>
              <p className="text-caption text-cl-slate">
                Created {istDateTime(v.createdAt)}
                {v.reviewedAt ? ` · reviewed ${istDateTime(v.reviewedAt)}` : ""}
                {v.publishedAt ? ` · published ${istDateTime(v.publishedAt)}` : ""}
              </p>
              {v.reviewFeedback && <p className="whitespace-pre-wrap rounded-badge bg-cl-cloud p-2 text-caption text-cl-charcoal">Reviewer notes: {v.reviewFeedback}</p>}
              {(v.sourceSpecHash || v.compiledArtifactHash) && (
                <details className="text-caption text-cl-slate">
                  <summary className="focus-ring cursor-pointer rounded-badge">Audit fingerprints</summary>
                  <p className="mt-1 break-all font-mono">Content: {v.sourceSpecHash || "—"}</p>
                  {v.compiledArtifactHash && <p className="break-all font-mono">Student page: {v.compiledArtifactHash}</p>}
                </details>
              )}
            </li>
          );
        })}
      </ol>

      <section className={cn(card, "flex min-w-0 flex-col gap-3 p-4")} aria-labelledby={`${uid}-cmp`}>
        <h3 id={`${uid}-cmp`} className="font-heading text-h3 font-semibold text-cl-charcoal">
          Compare versions
        </h3>
        <div className="flex flex-wrap items-end gap-2">
          {[
            { id: `${uid}-a`, label: "From", value: a, set: setA },
            { id: `${uid}-b`, label: "To", value: b, set: setB },
          ].map((s) => (
            <div key={s.id} className="flex min-w-0 flex-col gap-1">
              <label htmlFor={s.id} className="text-caption font-medium text-cl-slate">
                {s.label}
              </label>
              <select id={s.id} className={field} value={s.value} onChange={(e) => s.set(e.target.value)}>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.versionNumber} · {istDateTime(v.createdAt)}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <button type="button" className={btnSecondary} onClick={compare} disabled={busy} aria-busy={busy} data-history-compare="">
            {busy ? "Comparing…" : "Compare"}
          </button>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        {diff && (
          <div className="flex min-w-0 flex-col gap-2" data-history-diff={diff.summary.totalChanges}>
            <p className="text-body-sm text-cl-charcoal">
              {diff.summary.hasChanges
                ? `${diff.summary.totalChanges} ${diff.summary.totalChanges === 1 ? "change" : "changes"}: ${diff.summary.addedCount} added, ${diff.summary.modifiedCount} changed, ${diff.summary.removedCount} removed.`
                : "No changes between these versions."}
            </p>
            {changes.length > 0 && (
              <ul className="flex min-w-0 flex-col gap-1.5">
                {changes.map((c) => (
                  <li key={`${c.category}-${c.id}`} className="rounded-badge border border-cl-line p-2.5 text-caption" data-diff-change={c.changeType}>
                    <b className="text-cl-charcoal">{c.label}</b> <span className="text-cl-slate">· {c.changeType.toLowerCase()}</span>
                    {c.oldFormatted && c.changeType !== "ADDED" && <span className="mt-1 block break-words text-danger-800 line-through">{c.oldFormatted}</span>}
                    {c.newFormatted && c.changeType !== "REMOVED" && <span className="mt-1 block break-words text-success-800">{c.newFormatted}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
