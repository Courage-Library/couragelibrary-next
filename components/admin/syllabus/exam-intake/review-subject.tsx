"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { outlineDiff, reviewModel, type ItemState } from "@/lib/syllabus/exam-intake-view";
import type { ReviewItemView, ReviewScreen } from "@/services/syllabus/exam-intake.service";
import {
  addSubjectToExamAction,
  bulkExamItemsAction,
  decideExamItemAction,
  discardSubjectPasteAction,
  setExamOutlineAction,
  undoExamBulkAction,
} from "@/app/(site)/admin/syllabus/exams/actions";
import { Chip, btn, btnGhost, btnPrimary, crumbLink } from "./ui";

/**
 * EXAM-INTAKE-1 E2 screen 4 (mockup v4.1): one subject paste. Counts first; "Used by" before any shared outline change;
 * close matches one at a time ("Same thing: reuse it" saves the name as an alias — it changes the master for every
 * exam); bulk + Undo only for exact matches and new subtopics. "Add to exam" = fn_syllabus_exam_intake_import.
 */
type Filter = "needsYou" | "newItems" | "reused" | "all";

export function ReviewSubjectView({ screen, loadError }: { screen: ReviewScreen | null; loadError: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const model = useMemo(() => {
    if (!screen) return null;
    const outlines = new Map<string, string[]>();
    for (const i of screen.items) if (i.decisionNodeId && i.masterOutline) outlines.set(i.decisionNodeId, i.masterOutline);
    return reviewModel(screen.items, outlines);
  }, [screen]);
  const [filter, setFilter] = useState<Filter>(() => (model && model.filters.needsYou.length ? "needsYou" : "all"));

  if (!screen || !model) {
    return (
      <div className="flex flex-col gap-4 font-sans text-fg">
        <nav aria-label="Breadcrumb" className="text-body-sm text-fg-secondary">
          <Link className={crumbLink} href="/admin/syllabus">
            Syllabus
          </Link>
        </nav>
        <p role="alert" className="text-body text-danger-700">{loadError ?? "Could not load the paste."}</p>
      </div>
    );
  }
  const examId = screen.exam.id;
  const sessionId = screen.session.id;
  const examHref = `/admin/syllabus/exams/${examId}${screen.patternId ? `?pattern=${screen.patternId}` : ""}`;
  const open = screen.session.status === "REVIEW";
  const short = screen.exam.title.replace(/\s+(Constable|Examination|Exam)$/i, "");

  const run = (fn: () => Promise<unknown>, after?: (r: { success: true; data: unknown }) => void) =>
    start(async () => {
      setError(null);
      setNotice(null);
      const r = (await fn()) as { success?: boolean; data?: unknown };
      if (r && r.success === true) {
        after?.(r as { success: true; data: unknown });
        router.refresh();
      } else setError(actionErrorMessage(r));
    });

  const rows = screen.items.filter((i) => i.level !== "SUBJECT"); // the subject root is fixed (pre-linked), never decided here
  const ids = new Set(filter === "all" ? rows.map((i) => i.id) : model.filters[filter]);
  const visible = rows.filter((i) => ids.has(i.id));
  const conflicts = model.counts.sharedOutline;

  return (
    <div className="flex flex-col gap-6 font-sans text-fg" data-review-subject="">
      <nav aria-label="Breadcrumb" className="text-body-sm text-fg-secondary">
        <Link className={crumbLink} href="/admin/syllabus">
          Syllabus
        </Link>
        {" › "}
        <Link className={crumbLink} href={examHref}>
          {screen.exam.title}
        </Link>
        {" › "}
        {screen.subject.name}
      </nav>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-tight">
            {screen.subject.name} <span className="font-light text-fg-secondary">for {short}</span>
          </h1>
          <p className="mt-1 max-w-prose text-body-sm text-fg-secondary">
            {open ? "Decide the open items, then add this subject to the exam." : screen.session.status === "IMPORTED" ? "Added to the exam. Read-only." : "Discarded. Read-only."}
          </p>
          {screen.session.basedOn && <p className="mt-1 max-w-prose text-body-sm text-fg-secondary">Based on: {screen.session.basedOn}</p>}
        </div>
        {open && (
          <div className="flex flex-wrap gap-2">
            <Link className={btn} href={examHref}>
              Save and leave
            </Link>
            <button
              type="button"
              className={btnPrimary}
              disabled={pending || model.open > 0}
              data-review-add=""
              onClick={() => run(() => addSubjectToExamAction(examId, sessionId), () => router.push(examHref))}
            >
              {model.open > 0 ? `Add to exam · ${model.open} open` : "Add to exam"}
            </button>
          </div>
        )}
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-review-stats="">
        <Stat n={model.counts.reused} label="already in the master, reused" />
        <Stat n={model.counts.newToMaster} label="new, will join the master" />
        <Stat n={model.counts.close} label="close matches to decide" />
        <Stat n={conflicts} label="shared outline would change" alert={conflicts > 0} />
      </div>

      {(error || notice) && (
        <p role={error ? "alert" : "status"} className={`text-body-sm ${error ? "text-danger-700" : "text-success-800"}`}>
          {error ?? notice}
        </p>
      )}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter items">
        {(
          [
            ["needsYou", "Needs you", model.filters.needsYou.length],
            ["newItems", "New", model.filters.newItems.length],
            ["reused", "Reused", model.filters.reused.length],
            ["all", "All", rows.length],
          ] as const
        ).map(([k, l, n]) => (
          <button
            key={k}
            type="button"
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
            className={`focus-ring inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-[13px] font-semibold ${filter === k ? "border-fg bg-fg text-surface" : "border-line bg-surface text-fg"}`}
          >
            {l} <span className="tabular-nums opacity-75">{n}</span>
          </button>
        ))}
      </div>

      {open && (model.exactIds.length > 0 || model.newSubtopicIds.length > 0 || screen.lastBatch) && (
        <div className="flex flex-wrap gap-2" data-review-bulk="">
          {model.exactIds.length > 0 && (
            <button type="button" className={btn} disabled={pending} onClick={() => run(() => bulkExamItemsAction(examId, sessionId, "LINK_EXACT", model.exactIds), () => setNotice(`Reused ${model.exactIds.length} exact matches.`))}>
              {model.exactIds.length === 1 ? "Reuse the 1 exact match" : `Reuse all ${model.exactIds.length} exact matches`}
            </button>
          )}
          {model.newSubtopicIds.length > 0 && (
            <button type="button" className={btn} disabled={pending} onClick={() => run(() => bulkExamItemsAction(examId, sessionId, "APPROVE_CHILDREN", model.newSubtopicIds))}>
              {model.newSubtopicIds.length === 1 ? "Approve the 1 new subtopic" : `Approve all ${model.newSubtopicIds.length} new subtopics`}
            </button>
          )}
          {screen.lastBatch && (
            <button type="button" className={btnGhost} disabled={pending} onClick={() => run(() => undoExamBulkAction(examId, sessionId))}>
              Undo last ({screen.lastBatch.count})
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3" data-review-items="">
        {visible.length === 0 && <p className="text-body-sm text-fg-secondary">Nothing here.</p>}
        {visible.slice(0, 300).map((i) => (
          <ItemCard
            key={i.id}
            item={i}
            state={model.states.get(i.id) as ItemState}
            open={open}
            pending={pending}
            decide={(decision, nodeId) => run(() => decideExamItemAction(examId, sessionId, i.id, decision, nodeId))}
            outline={(action) => run(() => setExamOutlineAction(examId, sessionId, i.id, action))}
          />
        ))}
        {visible.length > 300 && <p className="text-body-sm text-fg-secondary">Showing the first 300 of {visible.length}. Decide these, or use a filter.</p>}
      </div>

      {open && (
        <div className="border-t border-line pt-4">
          <button
            type="button"
            className={btnGhost}
            disabled={pending}
            onClick={() => {
              if (window.confirm("Discard this paste? Items already approved stay in the master tree.")) run(() => discardSubjectPasteAction(examId, sessionId), () => router.push(examHref));
            }}
          >
            Discard this paste
          </button>
        </div>
      )}
    </div>
  );
}

function Stat({ n, label, alert }: { n: number; label: string; alert?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className={`text-[28px] font-semibold tabular-nums ${alert ? "text-danger-700" : ""}`}>{n}</span>
      <span className="text-body-sm text-fg-secondary">{label}</span>
    </div>
  );
}

const STATE_CHIP: Record<ItemState, { tone: "green" | "amber" | "muted" | "blue" | "coral"; text: string }> = {
  ROOT: { tone: "muted", text: "Subject" },
  WAIT_PARENT: { tone: "muted", text: "Decide the topic first" },
  EXACT: { tone: "green", text: "In the master" },
  CLOSE: { tone: "blue", text: "Close match" },
  NEW: { tone: "amber", text: "New to master" },
  CONFLICT_OPEN: { tone: "coral", text: "Shared outline would change" },
  CONFLICT_SET: { tone: "green", text: "Outline decided" },
  REUSED: { tone: "green", text: "Reused" },
  NEW_APPROVED: { tone: "green", text: "Approved, new" },
  IGNORED: { tone: "muted", text: "Ignored" },
};

function ItemCard({
  item,
  state,
  open,
  pending,
  decide,
  outline,
}: {
  item: ReviewItemView;
  state: ItemState;
  open: boolean;
  pending: boolean;
  decide: (decision: string, nodeId: string | null) => void;
  outline: (action: "KEEP" | "REPLACE") => void;
}) {
  const [pick, setPick] = useState<string | null>(item.candidates[0]?.node_id ?? null);
  const chip = STATE_CHIP[state];
  const conflict = state === "CONFLICT_OPEN" || state === "CONFLICT_SET";
  const parentPath = item.path.slice(0, -1);
  const used = [...new Map(item.usedBy.map((u) => [`${u.examTitle}|${u.status}`, u])).values()];
  return (
    <article className={`flex flex-col gap-3 rounded-card border bg-surface p-4 ${state === "CONFLICT_OPEN" ? "border-[1.5px] border-danger-700" : "border-line"}`} data-review-item={state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-body-sm text-fg-secondary">
          {parentPath.length ? `${parentPath.join(" › ")} › ` : ""}
          <b className="font-semibold text-fg">{item.name}</b>
          <span className="ml-2 text-[12px] uppercase tracking-[.04em]">{item.level === "TOPIC" ? "topic" : "subtopic"}</span>
        </div>
        <Chip tone={chip.tone}>{chip.text}</Chip>
      </div>

      {conflict && item.masterOutline && item.outline && (
        <>
          {used.length > 0 && (
            <p className="rounded-control bg-warning-50 px-3 py-2 text-body-sm text-warning-800" data-review-usedby="">
              <b className="font-semibold">Used by:</b> {used.map((u) => `${u.examTitle} (${u.status.toLowerCase()})`).join(", ")}. Replacing changes it for {used.length === 1 ? "that exam" : "those exams"} too.
            </p>
          )}
          <OutlineCompare master={item.masterOutline} pasted={item.outline} />
          {open && (
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={item.outlineAction === "KEEP"} className={item.outlineAction === "KEEP" ? btnPrimary : btn} disabled={pending} onClick={() => outline("KEEP")}>
                Keep current
              </button>
              <button type="button" aria-pressed={item.outlineAction === "REPLACE"} className={item.outlineAction === "REPLACE" ? btnPrimary : btn} disabled={pending} onClick={() => outline("REPLACE")}>
                Replace for all exams
              </button>
            </div>
          )}
        </>
      )}

      {state === "CLOSE" && (
        <>
          <p className="text-body-sm">
            The answer says <b>&quot;{item.name}&quot;</b>. The master has{" "}
            {item.candidates.length === 1 ? <b>&quot;{item.candidates[0].path.join(" › ")}&quot;</b> : "these close names:"}
          </p>
          {item.candidates.length > 1 && (
            <fieldset className="flex flex-col gap-1 text-body-sm">
              <legend className="sr-only">Which master item is it?</legend>
              {item.candidates.slice(0, 5).map((c) => (
                <label key={c.node_id} className="flex min-h-10 items-center gap-2">
                  <input type="radio" name={`pick-${item.id}`} checked={pick === c.node_id} onChange={() => setPick(c.node_id)} />
                  {c.path.join(" › ")}
                </label>
              ))}
            </fieldset>
          )}
          <p className="text-body-sm text-fg-secondary">Reusing saves &quot;{item.name}&quot; as another name in the master, so it matches by itself next time, for every exam.</p>
          {open && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnPrimary} disabled={pending || !pick} onClick={() => decide("ALIAS", pick)}>
                Same thing: reuse it
              </button>
              <button type="button" className={btn} disabled={pending} onClick={() => decide("APPROVE_NEW", null)}>
                Different: add as new
              </button>
              <button type="button" className={btnGhost} disabled={pending} onClick={() => decide("IGNORE", null)}>
                Ignore
              </button>
            </div>
          )}
        </>
      )}

      {state === "NEW" && (
        <>
          <p className="text-body-sm text-fg-secondary">Not in the master yet. Approve it and it joins the master; other exams can reuse it later.</p>
          {item.outline && item.outline.length > 0 && <OutlineList title="Outline from this answer" lines={item.outline} />}
          {open && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnPrimary} disabled={pending} onClick={() => decide("APPROVE_NEW", null)}>
                Approve
              </button>
              <button type="button" className={btnGhost} disabled={pending} onClick={() => decide("IGNORE", null)}>
                Ignore
              </button>
            </div>
          )}
        </>
      )}

      {state === "EXACT" && (
        <>
          <p className="text-body-sm text-fg-secondary">
            Matches <b className="text-fg">{(item.matchedPath ?? [item.name]).join(" › ")}</b> in the master.
          </p>
          {open && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={pending || !item.matchedNodeId} onClick={() => decide("LINK", item.matchedNodeId)}>
                Reuse
              </button>
              <button type="button" className={btnGhost} disabled={pending} onClick={() => decide("IGNORE", null)}>
                Ignore
              </button>
            </div>
          )}
        </>
      )}

      {state === "WAIT_PARENT" && <p className="text-body-sm text-fg-secondary">Decide the topic above first.</p>}
      {(state === "REUSED" || state === "NEW_APPROVED") && item.decisionPath && <p className="text-body-sm text-fg-secondary">Master: {item.decisionPath.join(" › ")}</p>}
    </article>
  );
}

function OutlineCompare({ master, pasted }: { master: string[]; pasted: string[] }) {
  const d = outlineDiff(master, pasted);
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-2 rounded-control bg-ink-50 p-3">
        <span className="text-body-sm text-fg-secondary">
          <b className="text-fg">Current outline</b> · {master.length} lines
        </span>
        <ol className="flex list-decimal flex-col gap-0.5 pl-5 text-body-sm">
          {master.map((l, k) => (
            <li key={k} className={d.removed.has(l) ? "text-danger-700 line-through" : ""}>
              {l}
            </li>
          ))}
        </ol>
      </div>
      <div className="flex min-w-0 flex-col gap-2 rounded-control bg-ink-50 p-3">
        <span className="text-body-sm text-fg-secondary">
          <b className="text-fg">From this answer</b> · {pasted.length} lines
        </span>
        <ol className="flex list-decimal flex-col gap-0.5 pl-5 text-body-sm">
          {pasted.map((l, k) => (
            <li key={k} className={d.added.has(l) ? "font-semibold text-success-800" : ""}>
              {d.added.has(l) ? `+ ${l}` : l}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function OutlineList({ title, lines }: { title: string; lines: string[] }) {
  return (
    <details className="text-body-sm">
      <summary className="cursor-pointer text-fg-secondary">
        {title} · {lines.length} lines
      </summary>
      <ol className="mt-1 list-decimal pl-5">
        {lines.map((l, k) => (
          <li key={k}>{l}</li>
        ))}
      </ol>
    </details>
  );
}
