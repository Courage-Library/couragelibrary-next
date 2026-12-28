"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  qfApproveAction,
  qfApproveAllSeenAction,
  qfBulkPublishAction,
  qfEditDraftAction,
  qfGetFocusItemAction,
  qfPublishAction,
  qfRejectAction,
  qfRequestChangesAction,
  qfSubmitForReviewAction,
} from "@/actions/question-factory.actions";
import {
  QF_REVIEW_CHECKLIST_ITEMS,
  type QuestionAuthoringItem,
  type QuestionOptionKey,
  type QuestionReviewChecklist,
  type QuestionReviewChecklistId,
  type QuestionReviewQueueItem,
  type QuestionVersionDetail,
} from "@/types/question-factory";
import { QuestionImage } from "@/components/questions/question-image";
import { figureAlt, optionImageAlt } from "@/lib/images/question-image";
import type { AutoCheck } from "@/lib/question-factory/auto-checks";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { StudioField, StudioPageHeader, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { TimeSensitiveSwitch } from "@/components/admin/questions/time-sensitive-switch";
import { ORIGIN_LABEL, STAGE_LABEL, SquareTag, stageTone } from "@/components/admin/questions/question-ui";
import { UnderlineText, plainUnderline } from "@/components/questions/underline-text";
import { Dialog } from "@/components/ui/dialog";
import { FAST_REVIEW_MAX } from "@/lib/question-factory/fast-review";
import { PASSAGE_KIND_LABEL } from "@/lib/questions/passage-set";
import { PassageSetPanel, type GetSet } from "@/components/admin/questions/passage-set-panel";
import {
  AutoCheckChips,
  ApproveLabel,
  ApproveSeenDone,
  ApproveSeenRunning,
  KEEP_OPEN,
  PublishDone,
  PublishRunning,
  ReviewBodySkeleton,
  createItemCache,
  isTypingTarget,
  publishAllLabel,
  publishBody,
  publishOneByOne,
  publishTitle,
  selectionNote,
  useStuck,
  type ApproveState,
  type PublishRun,
} from "@/components/admin/questions/review-polish";
import { ReviewFilterBar, ReviewStageTabs, SourceChips, groupTopics, matchesSource, type SourceFilter } from "@/components/admin/questions/review-filter-bar";

/**
 * ADMIN-UX-11 (owner design 147; decisions D3, D4) — Questions › REVIEW. The drafts waiting (typed, generated and
 * imported), filtered by stage, topic and origin. A row opens a side panel: what the student sees, the answer, the
 * explanation, the server's auto checks; then the decision through the EXISTING guarded actions:
 *   · In review → Approve & next (ONE question at a time, the six-item checklist ticked by hand — nothing pre-ticked;
 *     a blocking auto check stops it), Reject (a reason is required), Edit (a note → request changes → edit → resubmit);
 *   · Draft → Send for review, Edit;
 *   · Approved → Publish (single, after a confirmation; never automatic).
 * Bulk: REJECT (D3) — the existing single reject action in a sequential loop, at most 50 per run, one shared reason
 * (required); every failure is listed. Keys: A approve, R reject, J next, K previous.
 * REVIEW-STUDENT-FIXPACK (owner decision F16, 17 Dec 2026) — FAST REVIEW, ADMIN ONLY (the server checks the role again):
 *   · an admin may approve a DRAFT directly (Send for review stays, optional); staff keep the old flow;
 *   · key A (admin) = all six checks confirmed (ticked on screen) + approve + next; the audit row records the six and "key_A";
 *   · "Approve all seen": only the questions this admin opened in the panel during THIS visit (the server's viewed marks,
 *     the session id below) — anything not viewed is refused by the server; at most 50; a confirmation shows the count;
 *   · bulk Publish for selected APPROVED questions, each through the same server publish; every failure is listed.
 *   There is no approve-all of unseen questions, and nothing publishes unless it is APPROVED.
 * F14: after every change the panel reloads the question (stage + buttons); refusals come back in plain English.
 * F15: the reject / publish / bulk confirmations are the shared centred modal (focus trapped, Esc closes).
 * ADMIN-POLISH (owner-approved mockup + answers, 27 Dec 2026) — looks and feedback only, the rules above unchanged:
 *   · pill tabs with counts (Waiting for review · Drafts · Ready to publish · All), one compact filter bar, a "Shortcuts" toggle;
 *   · a tinted selection toolbar: "Approve N you've opened" (= the old "Approve all seen", same server rule), the one Publish
 *     pill (blue only when it has an approved question to publish) and, on Ready to publish, "Publish all N approved";
 *   · publishing shows live progress: ONE existing bulk publish call per question (qfBulkPublishAction with one id, passed in
 *     to the runner), so the counter moves only on a real server answer; the first sign-in / permission refusal stops it;
 *   · the drawer: one header row, chips for the automatic checks, short labels for the six checks (still ticked by hand; an
 *     admin's "Tick all" only ticks), one-row footer; Approve shows a spinner, then "Approved" only after the server confirmed;
 *   · J / K: the neighbours are read ahead WITHOUT the review session (no viewed mark); a question is shown only after the read
 *     WITH the session answers (owner rule), with a skeleton meanwhile.
 */
type Res = { success?: boolean; ok?: boolean; error?: unknown; message?: unknown; data?: unknown };
type FocusItem = { detail: QuestionVersionDetail; otherLanguageStem: string | null; checks: AutoCheck[] };
type Stage = "review" | "draft" | "approved" | "all";
export const BULK_REJECT_MAX = 50;
/** ADMIN-BUTTONS-1 danger: red text, 48 px in the admin shell; always behind a confirm (the reason dialog) */
const dangerAction = "adm-btn-danger focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 text-[14px] font-semibold text-danger-700 hover:bg-danger-50 disabled:cursor-not-allowed disabled:opacity-50";

const STAGES: Array<{ key: Stage; label: string }> = [
  { key: "review", label: "Waiting for review" },
  { key: "draft", label: "Drafts" },
  { key: "approved", label: "Ready to publish" },
  { key: "all", label: "All" },
];
/** ADMIN-POLISH: the six checks' short labels on screen (the full wording is each label's tooltip; the ids and the rule are unchanged) */
const CHECK_SHORT: Record<QuestionReviewChecklistId, string> = {
  correct_key_verified: "Answer key verified",
  explanation_correct: "Explanation correct, explains the trap",
  no_ambiguity: "Only one defensible answer",
  topic_correct: "Topic / subtopic right",
  difficulty_sensible: "Difficulty fits the exam",
  provenance_verified: "Source verified (PYQ or original)",
};
const inStage = (s: Stage, lifecycle: string) =>
  s === "all" ? true : s === "review" ? lifecycle === "IN_REVIEW" : s === "approved" ? lifecycle === "APPROVED" : lifecycle === "DRAFT" || lifecycle === "CHANGES_REQUESTED";

export function failedMessage(res: Res | null | undefined): string | null {
  if (res && res.success === true) return null;
  const m = res && (typeof res.message === "string" ? res.message : typeof res.error === "string" ? res.error : null);
  return m || "The action did not complete. Nothing was changed.";
}

/** the bulk reject loop (D3): sequential, at most 50, one shared reason — every failure is returned, nothing is skipped silently */
export async function rejectSequentially(
  ids: string[],
  reason: string,
  reject: (id: string, notes: string) => Promise<Res>,
  onProgress?: (done: number) => void,
): Promise<{ rejected: string[]; failed: Array<{ id: string; message: string }> }> {
  const why = reason.trim();
  if (!why) throw new Error("A reason is required.");
  if (ids.length > BULK_REJECT_MAX) throw new Error(`At most ${BULK_REJECT_MAX} questions per run.`);
  const rejected: string[] = [];
  const failed: Array<{ id: string; message: string }> = [];
  for (let i = 0; i < ids.length; i++) {
    const res = await reject(ids[i], why).catch((e: unknown) => ({ success: false, message: e instanceof Error ? e.message : "The request failed." }) as Res);
    const err = failedMessage(res);
    if (err) failed.push({ id: ids[i], message: err });
    else rejected.push(ids[i]);
    onProgress?.(i + 1);
  }
  return { rejected, failed };
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "–" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};

/** reads one question for the panel; the default is the existing guarded action (only the screenshot fixture passes another) */
type GetItem = (versionId: string, reviewSessionId?: string) => Promise<Res>;
const readItem: GetItem = (versionId, reviewSessionId) => qfGetFocusItemAction(versionId, reviewSessionId) as Promise<Res>;
type BulkRes = { done: string[]; failed: Array<{ id: string; message: string }> };
/** one random id per visit to Review: the server's viewed marks are written with it (F16 c) */
const newSessionId = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "");

export function ReviewQueue({
  items: initialItems,
  inReviewTotal,
  loadError,
  getItem = readItem,
  initialOpenId = null,
  batch = null,
  isAdmin = false,
  getSet,
  initialSetId = null,
}: {
  items: QuestionReviewQueueItem[];
  inReviewTotal: number | null;
  loadError: string | null;
  getItem?: GetItem;
  initialOpenId?: string | null;
  /** BULK-IMPORTER-2: the list is ONE bulk import (Review this batch); starts on "All" so its drafts show */
  batch?: { count: number } | null;
  /** REVIEW-STUDENT-FIXPACK F16: shows the admin-only fast review controls (the server refuses them for staff anyway) */
  isAdmin?: boolean;
  /** PASSAGE-GROUPS P1: reads one set for its drawer (default: the guarded action; only the screenshot fixture passes another) */
  getSet?: GetSet;
  /** PASSAGE-GROUPS P1: a set to open first (?set=…) */
  initialSetId?: string | null;
}) {
  const router = useRouter();
  const [items, setItems] = useState<QuestionReviewQueueItem[]>(initialItems);
  const [stage, setStage] = useState<Stage>(batch ? "all" : "review");
  const [topic, setTopic] = useState("ALL");
  const [source, setSource] = useState<SourceFilter>("ALL");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  /** PASSAGE-GROUPS P1: the open passage set (its own drawer: the whole set is decided together) */
  const [openSetId, setOpenSetId] = useState<string | null>(initialSetId);
  const [announce, setAnnounce] = useState("");
  // bulk reject
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkDone, setBulkDone] = useState(0);
  const [bulkResult, setBulkResult] = useState<{ rejected: number; failed: Array<{ id: string; message: string }> } | null>(null);
  const [isBulkRunning, setIsBulkRunning] = useState(false);
  // F16: this visit's review session (viewed marks) and the questions opened in the panel during it
  const [reviewSessionId] = useState(newSessionId);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [fast, setFast] = useState<null | "approveSeen" | "publish">(null);
  const [fastResult, setFastResult] = useState<BulkRes | null>(null);
  const [fastError, setFastError] = useState<string | null>(null);
  const [isFastRunning, setIsFastRunning] = useState(false);
  // ADMIN-POLISH: the publish run (one server answer per question), what it was sent, and the rows on their way out
  const [pubAnswered, setPubAnswered] = useState(0);
  const [pubRun, setPubRun] = useState<PublishRun | null>(null);
  const [pubSent, setPubSent] = useState<{ ids: string[]; skipped: number }>({ ids: [], skipped: 0 });
  const pubStop = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);
  /** rows decided in this list stay (tinted) until the filters change; published rows fade out */
  const [stay, setStay] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  /** the next question to open after an approval, fixed when the server confirmed (the row then leaves the list) */
  const nextAfter = useRef(new Map<string, string | null>());
  const getSessionItem = useCallback<GetItem>((id) => getItem(id, reviewSessionId || undefined), [getItem, reviewSessionId]);

  const topics = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of items) if (i.topicId) m.set(i.topicId, i.topicName ?? "Topic");
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);
  const topicGroups = useMemo(() => {
    const subjectOf: Record<string, string> = {};
    for (const i of items) if (i.topicId && i.subjectName) subjectOf[i.topicId] = i.subjectName;
    return groupTopics(topics, subjectOf);
  }, [items, topics]);
  const counts = useMemo(() => {
    const c: Record<Stage, number> = { review: 0, draft: 0, approved: 0, all: items.length };
    for (const i of items) for (const s of ["review", "draft", "approved"] as const) if (inStage(s, i.lifecycleStatus)) c[s] += 1;
    return c;
  }, [items]);
  const query = search.trim().toLowerCase();
  const passes = useCallback(
    (i: QuestionReviewQueueItem) =>
      (topic === "ALL" || i.topicId === topic) &&
      matchesSource(source, i.origin, !!i.passageSet) &&
      (!query || plainUnderline(i.stemPreview).toLowerCase().includes(query) || (!!i.passageSet && `${i.passageSet.key} ${i.passageSet.title ?? ""}`.toLowerCase().includes(query))),
    [topic, source, query],
  );
  const shown = useMemo(() => items.filter((i) => inStage(stage, i.lifecycleStatus) && passes(i)), [items, stage, passes]);
  /** what the table draws: the list, plus the rows decided here (tinted) until the filters change */
  const listed = useMemo(() => items.filter((i) => (inStage(stage, i.lifecycleStatus) && passes(i)) || stay.has(i.versionId)), [items, stage, passes, stay]);
  // PASSAGE-GROUPS P1: a question of a set is never one row of its own — one row per set opens the set's drawer; it is
  // never selected for a bulk action and never stepped to with J / K (the database refuses it on its own anyway)
  const shownIds = shown.filter((i) => !i.passageSet).map((i) => i.versionId);
  const setHeads = useMemo(() => {
    const first = new Map<string, { id: string; count: number }>();
    for (const i of shown) {
      if (!i.passageSet) continue;
      const at = first.get(i.passageSet.passageVersionId);
      if (at) at.count += 1;
      else first.set(i.passageSet.passageVersionId, { id: i.versionId, count: 1 });
    }
    return new Map([...first.values()].map((v) => [v.id, v.count]));
  }, [shown]);
  /** a row can be selected: in review (bulk reject) or, for an admin, approved (bulk publish) */
  const canSelect = (lifecycle: string) => lifecycle === "IN_REVIEW" || (isAdmin && lifecycle === "APPROVED");
  const rejectable = shown.filter((i) => !i.passageSet && canSelect(i.lifecycleStatus));
  const selectedIds = [...selected].filter((id) => items.some((i) => i.versionId === id && i.lifecycleStatus === "IN_REVIEW"));
  /** F16 d: the selected APPROVED questions (only these are sent; the server refuses anything not APPROVED anyway) */
  const publishIds = isAdmin ? [...selected].filter((id) => items.some((i) => i.versionId === id && i.lifecycleStatus === "APPROVED")) : [];
  const allRejectableSelected = rejectable.length > 0 && rejectable.every((i) => selected.has(i.versionId));
  /** F16 c: the questions opened in the panel during this visit that can still be approved (the server checks its own marks) */
  const seenIds = isAdmin ? items.filter((i) => !i.passageSet && seen.has(i.versionId) && (i.lifecycleStatus === "DRAFT" || i.lifecycleStatus === "IN_REVIEW")).map((i) => i.versionId) : [];
  /** ADMIN-POLISH: on Ready to publish with nothing selected, Publish takes every approved question listed (sets publish in their drawer) */
  const publishAll = isAdmin && stage === "approved" && selected.size === 0;
  const approvedListed = shown.filter((i) => !i.passageSet && i.lifecycleStatus === "APPROVED").map((i) => i.versionId);
  const publishTarget = publishAll ? approvedListed : publishIds;
  const fastIds = fast === "approveSeen" ? seenIds.slice(0, FAST_REVIEW_MAX) : publishTarget.slice(0, FAST_REVIEW_MAX);
  const openedCount = Math.min(seenIds.length, FAST_REVIEW_MAX);

  /** a filter changed: the decided rows kept for context go */
  useEffect(() => {
    setStay((prev) => (prev.size ? new Set() : prev));
  }, [stage, topic, source, query]);

  /** a decision changed this version: show its new stage (or drop it when it left the queue) */
  const applyChange = useCallback((versionId: string, to: string | null) => {
    setItems((prev) => (to === null ? prev.filter((i) => i.versionId !== versionId) : prev.map((i) => (i.versionId === versionId ? { ...i, lifecycleStatus: to as QuestionReviewQueueItem["lifecycleStatus"] } : i))));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(versionId);
      return next;
    });
  }, []);

  /** the next row of the current list after `id` (or the one before it at the end) */
  const neighbour = useCallback(
    (id: string, dir: 1 | -1) => {
      const at = shownIds.indexOf(id);
      if (at < 0) return shownIds[0] ?? null;
      return shownIds[at + dir] ?? null;
    },
    [shownIds],
  );

  const runBulkReject = async () => {
    const ids = selectedIds.slice(0, BULK_REJECT_MAX);
    if (!bulkReason.trim() || ids.length === 0 || isBulkRunning) return;
    setIsBulkRunning(true);
    setBulkDone(0);
    setBulkResult(null);
    const out = await rejectSequentially(ids, bulkReason, (id, notes) => qfRejectAction(id, notes) as Promise<Res>, setBulkDone);
    for (const id of out.rejected) applyChange(id, null);
    setBulkResult({ rejected: out.rejected.length, failed: out.failed });
    setAnnounce(`${out.rejected.length} rejected${out.failed.length ? `, ${out.failed.length} not rejected` : ""}.`);
    setIsBulkRunning(false);
    if (out.failed.length === 0) {
      setBulkOpen(false);
      setBulkReason("");
    }
    router.refresh();
  };

  /** the dialog's count: what was sent once a run is done (the list changes under it), else what will be sent */
  const fastShown = fastResult ? fastResult.done.length + fastResult.failed.length : fastIds.length;
  /** a failure line names the question by its first words */
  const stemOf = (id: string) => plainUnderline(items.find((i) => i.versionId === id)?.stemPreview, { cut: true }).slice(0, 60) || id.slice(0, 8);

  /** F16 c: ONE server call for the batch (the server checks the role, the cap and the viewed marks, per id) */
  const runApproveSeen = async () => {
    const ids = [...fastIds];
    if (fast !== "approveSeen" || ids.length === 0 || isFastRunning) return;
    setIsFastRunning(true);
    setFastResult(null);
    setFastError(null);
    const res = (await qfApproveAllSeenAction(ids, reviewSessionId).catch(() => null)) as Res | null;
    const err = failedMessage(res);
    if (err) setFastError(err);
    else {
      const out = (res as { data: BulkRes }).data;
      for (const id of out.done) applyChange(id, "APPROVED");
      setFastResult(out);
      setAnnounce(`${out.done.length} approved${out.failed.length ? `, ${out.failed.length} not approved` : ""}.`);
    }
    setIsFastRunning(false);
    router.refresh();
  };

  /**
   * F16 d + ADMIN-POLISH item 1 (owner, 27 Dec 2026): publish ONE question per call through the existing admin-only bulk
   * publish (the server checks the role, APPROVED and the cap each time), so the ring and the counter move only when a
   * server answer arrives. The first sign-in / permission refusal stops the run; every other refusal is listed.
   */
  const runPublish = async () => {
    const ids = [...fastIds];
    if (fast !== "publish" || ids.length === 0 || isFastRunning) return;
    pubStop.current = false;
    setPubSent({ ids, skipped: publishAll ? 0 : selectedIds.length });
    setPubAnswered(0);
    setPubRun(null);
    setFastError(null);
    setIsFastRunning(true);
    const out = await publishOneByOne(ids, (one) => qfBulkPublishAction(one) as Promise<Res>,  (n) => setPubAnswered(n), () => !pubStop.current);
    setPubRun(out);
    setIsFastRunning(false);
    setAnnounce(`${out.done.length} published${out.failed.length ? `, ${out.failed.length} not published` : ""}${out.stopped ? `. Stopped: ${out.stopped.message}` : ""}.`);
    // the published rows fade out, then leave the list (the Ready to publish / All counts follow)
    setLeaving(new Set(out.done));
    window.setTimeout(() => {
      for (const id of out.done) applyChange(id, null);
      setLeaving(new Set());
    }, 320);
    router.refresh();
  };
  const closeFast = () => {
    if (fast === "publish" && isFastRunning) pubStop.current = true; // the rest are not sent; they stay approved
    else if (isFastRunning) return;
    setFast(null);
    setPubRun(null);
  };
  const openPublish = () => {
    setPubRun(null);
    setPubAnswered(0);
    setFastError(null);
    setFast("publish");
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const publishCount = Math.min(publishTarget.length, FAST_REVIEW_MAX);
  const publishLabel = publishAll ? publishAllLabel(publishTarget.length) : publishTarget.length > FAST_REVIEW_MAX ? `Publish ${FAST_REVIEW_MAX} of ${publishTarget.length} approved` : `Publish ${publishCount}`;
  const publishReason = selected.size === 0 ? "Select approved questions to publish." : "None of the selected questions is approved yet.";
  const showToolbar = isAdmin ? selected.size > 0 || seenIds.length > 0 || (stage === "approved" && approvedListed.length > 0) : selectedIds.length > 0;
  const pubPhase: "confirm" | "progress" | "done" = pubRun ? "done" : isFastRunning ? "progress" : "confirm";
  const pubN = pubPhase === "confirm" ? fastIds.length : pubSent.ids.length;
  /** ADMIN-POLISH-2 item 2: Approve N you've opened — confirm → "Approving N…" (one server call) → "N approved ✓" + every refusal */
  const seenPhase: "confirm" | "progress" | "done" = fastResult ? "done" : isFastRunning ? "progress" : "confirm";
  const barStuck = useStuck(barRef, showToolbar);

  return (
    <div className="max-w-7xl space-y-4 pb-16" data-questions-review="">
      <StudioPageHeader
        title="Review"
        description="Drafts waiting for a decision: typed, generated with AI or imported. Open one to check it as a student would see it."
        meta={inReviewTotal !== null && inReviewTotal > counts.review ? <SquareTag tone="muted">{inReviewTotal} in review in all; the newest 500 drafts are listed</SquareTag> : undefined}
      />
      {loadError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{loadError}</p>}
      {batch && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-control border border-primary-200 bg-primary-50 px-3 py-2 text-body-sm text-fg" data-review-batch-filter="">
          <span>
            Showing one bulk import: {batch.count} question{batch.count === 1 ? "" : "s"}. An edited question stays in this view until it is published or rejected.
          </span>
          <Link href="/admin/questions/review" className="focus-ring font-semibold text-link underline-offset-2 hover:underline">
            Show all drafts
          </Link>
        </p>
      )}
      <p className="sr-only" aria-live="polite">{announce}</p>

      <ReviewStageTabs
        stages={STAGES}
        counts={counts}
        selected={stage}
        onSelect={(k) => {
          setStage(k);
          setSelected(new Set());
        }}
      />
      <ReviewFilterBar
        search={search}
        onSearch={setSearch}
        topicGroups={topicGroups}
        topic={topic}
        onTopic={setTopic}
        isAdmin={isAdmin}
        sourceSlot={
          <StudioField label="How it was added" htmlFor="rq-source-ALL" className="min-w-0 flex-row flex-wrap items-center gap-2">
            <SourceChips value={source} onChange={setSource} idPrefix="rq-source" />
          </StudioField>
        }
      />

      {showToolbar && (
        <div ref={barRef} className={`cl-rq-bar ${barStuck ? "rounded-b-card" : "rounded-card"} flex flex-wrap items-center justify-between gap-3 px-4 py-3`} role="region" aria-label="Selected questions" data-stuck={barStuck || undefined} data-review-bulk="">
          <p className="text-body-sm text-fg">
            <span className="font-semibold" data-review-selected="">{selected.size === 0 ? "Nothing selected" : `${selected.size} selected`}</span>
            {isAdmin && selected.size > 0 && <span className="text-fg-secondary"> · {selectionNote(publishIds.length, selectedIds.length)}</span>}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && seenIds.length > 0 && (
              <button type="button" onClick={() => { setFastResult(null); setFastError(null); setFast("approveSeen"); }} className={studioQuietAction} title="Only the questions you opened in the review panel during this visit" data-review-approve-seen="">
                Approve {openedCount} you&apos;ve opened
              </button>
            )}
            {selectedIds.length > 0 && (
              <button type="button" onClick={() => { setBulkResult(null); setBulkOpen(true); }} className={dangerAction}>
                Reject {Math.min(selectedIds.length, BULK_REJECT_MAX)} in review…
              </button>
            )}
            {isAdmin && (
              <button type="button" onClick={openPublish} disabled={publishCount === 0} aria-describedby={publishCount === 0 ? "rq-publish-why" : undefined} className={`focus-ring ${publishCount > 0 ? studioPrimaryAction : studioQuietAction}`} data-review-bulk-publish="">
                {publishLabel}
              </button>
            )}
            {isAdmin && publishCount === 0 && (
              <span id="rq-publish-why" className="text-body-sm text-fg-secondary">
                {publishReason}
              </span>
            )}
            {selected.size > 0 && (
              <button type="button" onClick={() => setSelected(new Set())} className={studioQuietAction}>
                Clear selection
              </button>
            )}
          </div>
          {(selectedIds.length > BULK_REJECT_MAX || publishTarget.length > FAST_REVIEW_MAX) && <p className="w-full text-body-sm text-fg-secondary">At most {BULK_REJECT_MAX} per run; the first {BULK_REJECT_MAX} are used. Run it again for the rest.</p>}
        </div>
      )}

      {listed.length === 0 ? (
        <StudioPanel className="text-center">
          <p className="text-body font-semibold text-fg">Nothing here.</p>
          <p className="text-body-sm text-fg-secondary">{stage === "review" ? "No draft is waiting for review. Drafts appear here after Send for review." : "No question matches these filters."}</p>
        </StudioPanel>
      ) : (
        <div id="rq-list" className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full border-collapse sm:min-w-[42rem] text-left text-body-sm" data-review-table="">
            <caption className="sr-only">Drafts to review</caption>
            <thead className="border-b border-line bg-ink-50 text-caption font-medium text-cl-slate">
              <tr>
                <th scope="col" className="w-12 px-3 py-2">
                  <input
                    type="checkbox"
                    disabled={rejectable.length === 0}
                    checked={allRejectableSelected}
                    onChange={() =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (allRejectableSelected) rejectable.forEach((i) => next.delete(i.versionId));
                        else rejectable.forEach((i) => next.add(i.versionId));
                        return next;
                      })
                    }
                    aria-label={isAdmin ? "Select every question in this list that is in review or approved" : "Select every question waiting for review in this list"}
                    className="size-5"
                  />
                </th>
                <th scope="col" className="px-3 py-2">Question</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Added</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Status</th>
              </tr>
            </thead>
            <tbody>
              {listed.map((i) => i.passageSet ? (
                setHeads.has(i.versionId) && <SetQueueRow key={i.versionId} item={i} onOpen={setOpenSetId} />
              ) : (
                <tr
                  key={i.versionId}
                  className={`border-b border-line last:border-0 ${stay.has(i.versionId) ? "bg-success-50" : "hover:bg-ink-50"} ${leaving.has(i.versionId) ? "cl-row-leave" : ""} ${openId === i.versionId ? "bg-cl-blue-tint" : ""}`}
                  data-review-row=""
                  data-row-state={leaving.has(i.versionId) ? "leaving" : stay.has(i.versionId) ? "decided" : undefined}
                >
                  <td className="px-3 py-3 align-top">
                    {canSelect(i.lifecycleStatus) && !stay.has(i.versionId) && (
                      <input
                        type="checkbox"
                        checked={selected.has(i.versionId)}
                        onChange={() => toggle(i.versionId)}
                        aria-label={`Select question ${i.questionId.slice(0, 8)}`}
                        className="size-5"
                      />
                    )}
                  </td>
                  <td className="max-w-[36rem] px-3 py-3 align-top">
                    <button type="button" onClick={() => setOpenId(i.versionId)} className="focus-ring block w-full rounded-control text-left">
                      <span className="line-clamp-2 font-semibold text-fg"><UnderlineText text={i.stemPreview} cut /></span>
                      <span className="mt-0.5 block text-caption text-fg-secondary">
                        {i.topicName ?? "No topic"} · <span className="capitalize">{i.difficulty}</span>
                      </span>
                      {/* phone: status and how it was added sit under the question (their columns are hidden) */}
                      <span className="mt-1 flex flex-wrap items-center gap-1 text-caption text-fg-secondary sm:hidden">
                        <SquareTag tone={stageTone(i.lifecycleStatus)}>{STAGE_LABEL[i.lifecycleStatus] ?? i.lifecycleStatus}</SquareTag>
                        {ORIGIN_LABEL[i.origin] ?? "Older question"}
                      </span>
                    </button>
                  </td>
                  <td className="hidden whitespace-nowrap px-3 py-3 align-top text-fg-secondary sm:table-cell">
                    {ORIGIN_LABEL[i.origin] ?? "Older question"}
                    <span className="block text-caption">{fmtDate(i.createdAt)}</span>
                  </td>
                  <td className="hidden px-3 py-3 align-top sm:table-cell">
                    <SquareTag tone={stageTone(i.lifecycleStatus)}>{STAGE_LABEL[i.lifecycleStatus] ?? i.lifecycleStatus}</SquareTag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ReviewPanel
        versionId={openId}
        getItem={getSessionItem}
        peek={getItem}
        isAdmin={isAdmin}
        position={openId ? { at: shownIds.indexOf(openId) + 1, of: shownIds.length } : null}
        neighbours={openId ? [neighbour(openId, 1), neighbour(openId, -1)] : []}
        onSeen={(id) => setSeen((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))}
        onClose={() => setOpenId(null)}
        onMove={(dir) => openId && setOpenId(neighbour(openId, dir) ?? openId)}
        onApproved={(versionId) => {
          // the server confirmed: fix the next question now, then show the change (counts, the tinted row)
          nextAfter.current.set(versionId, neighbour(versionId, 1) ?? neighbour(versionId, -1));
          setStay((prev) => new Set(prev).add(versionId));
          applyChange(versionId, "APPROVED");
        }}
        onDecided={(versionId, to, say) => {
          const fixed = nextAfter.current.has(versionId);
          const nextId = fixed ? (nextAfter.current.get(versionId) ?? null) : (neighbour(versionId, 1) ?? neighbour(versionId, -1));
          nextAfter.current.delete(versionId);
          applyChange(versionId, to);
          setAnnounce(say);
          if (to === null || to === "APPROVED") setOpenId(nextId);
          router.refresh();
        }}
      />

      <PassageSetPanel
        passageVersionId={openSetId}
        isAdmin={isAdmin}
        getSet={getSet}
        onClose={() => setOpenSetId(null)}
        onDecided={(passageVersionId, to, say, nextId) => {
          setItems((prev) =>
            to === null
              ? prev.filter((i) => i.passageSet?.passageVersionId !== passageVersionId)
              : prev.map((i) => (i.passageSet?.passageVersionId === passageVersionId ? { ...i, lifecycleStatus: to as QuestionReviewQueueItem["lifecycleStatus"], passageSet: { ...i.passageSet, lifecycleStatus: to as QuestionReviewQueueItem["lifecycleStatus"] } } : i)),
          );
          setAnnounce(say);
          if (nextId) setOpenSetId(nextId);
          router.refresh();
        }}
      />

      {/* bulk REJECT: one shared reason (required) — the shared centred modal (F15) */}
      <Dialog open={bulkOpen} onOpenChange={(o) => !o && setBulkOpen(false)} title={`Reject ${Math.min(selectedIds.length, BULK_REJECT_MAX)} questions`} className="max-w-lg">
        {bulkOpen && (
          <form
            className="space-y-3"
            data-review-bulk-dialog=""
            onSubmit={(e) => {
              e.preventDefault();
              void runBulkReject();
            }}
          >
            <p className="text-body-sm text-fg-secondary">They are rejected one at a time with the same reason. A rejected draft does not come back to review.</p>
            <StudioField label="Reason (required)" htmlFor="rq-bulk-reason">
              <textarea id="rq-bulk-reason" value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} rows={3} required className={`${studioControl} py-2`} />
            </StudioField>
            {isBulkRunning && <p className="text-body-sm" aria-live="polite">Rejecting… {bulkDone} of {Math.min(selectedIds.length, BULK_REJECT_MAX)}</p>}
            {bulkResult && (
              <div role="alert" className="space-y-1 text-body-sm">
                <p className="font-semibold">{bulkResult.rejected} rejected · {bulkResult.failed.length} not rejected</p>
                <ul className="max-h-40 space-y-0.5 overflow-y-auto text-danger-700">
                  {bulkResult.failed.map((f) => (
                    <li key={f.id}>
                      {stemOf(f.id)}: {f.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setBulkOpen(false)} className={studioQuietAction}>{bulkResult ? "Close" : "Cancel"}</button>
              <button type="submit" disabled={!bulkReason.trim() || isBulkRunning || selectedIds.length === 0} className={dangerAction}>
                {isBulkRunning ? "Rejecting…" : "Reject"}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      {/* F16 c Approve you've opened · F16 d / ADMIN-POLISH 1 Publish: confirm → live progress → done; every refusal is listed */}
      <Dialog
        open={fast !== null}
        onOpenChange={(o) => !o && closeFast()}
        dismissible={fast === "publish" || !isFastRunning}
        title={fast === "approveSeen" ? (seenPhase === "confirm" ? `Approve ${fastShown} question${fastShown === 1 ? "" : "s"} you opened?` : seenPhase === "progress" ? "Approving…" : "Approving finished") : pubPhase === "confirm" ? publishTitle(pubN) : pubPhase === "progress" ? "Publishing…" : "Publishing finished"}
        className="max-w-lg"
      >
        {fast === "approveSeen" && (
          <div className="space-y-3" data-review-fast-dialog={fast} data-approve-seen-phase={seenPhase}>
            {seenPhase === "confirm" && (
              <p className="text-body-sm text-fg-secondary">
                Only questions you opened in the review panel during this visit. Your approval confirms all six checks for each one; questions that fail an automatic check are not approved.
              </p>
            )}
            {seenPhase === "progress" && <ApproveSeenRunning total={fastIds.length} />}
            {fastError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{fastError}</p>}
            {seenPhase === "done" && fastResult && (
              <ApproveSeenDone done={fastResult.done.length} failed={fastResult.failed.length}>
                <ul className="max-h-40 divide-y divide-line overflow-y-auto rounded-control border border-line text-body-sm">
                  {fastResult.failed.map((f) => (
                    <li key={f.id} className="px-3 py-2 text-fg">
                      <span className="font-semibold">{stemOf(f.id)}</span>: {f.message}
                    </li>
                  ))}
                </ul>
              </ApproveSeenDone>
            )}
          </div>
        )}
        {fast === "publish" && (
          <div className="space-y-4" data-review-fast-dialog={fast} data-publish-phase={pubPhase}>
            {pubPhase === "confirm" && <p className="text-body-sm text-fg-secondary">{publishBody(pubN, publishAll ? 0 : selectedIds.length)}</p>}
            {pubPhase === "confirm" && <p className="text-body-sm text-fg-secondary">{KEEP_OPEN}</p>}
            {pubPhase === "progress" && <PublishRunning answered={pubAnswered} total={pubSent.ids.length} />}
            {pubPhase === "done" && pubRun && <PublishDone run={pubRun} notSent={pubSent.ids.length - pubAnswered} stemOf={stemOf} />}
          </div>
        )}
        {fast !== null && (
          <div className="mt-4 flex justify-end gap-2">
            {(fast === "publish" ? pubPhase !== "done" : seenPhase === "confirm") && (
              <button type="button" onClick={fast === "publish" ? closeFast : () => setFast(null)} className={studioQuietAction}>
                {fast === "publish" && pubPhase === "progress" ? "Close" : "Cancel"}
              </button>
            )}
            {(fast === "publish" ? pubPhase !== "progress" : seenPhase !== "progress") && (
              <button
                type="button"
                onClick={fast === "approveSeen" ? (seenPhase === "done" ? () => setFast(null) : () => void runApproveSeen()) : pubPhase === "done" ? closeFast : () => void runPublish()}
                disabled={fast === "approveSeen" ? seenPhase === "confirm" && fastIds.length === 0 : pubPhase === "confirm" && fastIds.length === 0}
                className={studioPrimaryAction}
              >
                {fast === "approveSeen" ? (seenPhase === "done" ? "Done" : `Approve ${fastIds.length}`) : pubPhase === "done" ? "Done" : `Publish ${fastIds.length}`}
              </button>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}

/** the side panel: student view, answer, explanation, auto checks; the decision for the version's stage */
/**
 * ADMIN-POLISH-2 item 1 (owner, 28 Dec 2026): the drawer's own, denser question view — admin only, no outer card and no
 * "Question 1" label. Each option is one ~46 px row; the right one is green with "Correct" at the end of the same line
 * (text, not colour alone). The student pages keep the shared QuestionRenderer.
 */
function ReviewQuestionView({ stem, imageUrl, options, correctKey }: { stem: string; imageUrl: string | null; options: Array<{ key: string; text: string; imageUrl?: string | null }>; correctKey: string | null }) {
  return (
    <div className="space-y-3" data-review-question="">
      <div className="whitespace-pre-line text-body-lg text-fg" data-review-stem="">
        <UnderlineText text={stem} />
      </div>
      <QuestionImage key={imageUrl ?? "none"} src={imageUrl} alt={figureAlt(1)} />
      <ul aria-label="Options" className="cl-rq-options">
        {options.map((o) => {
          const right = o.key === correctKey;
          return (
            <li key={o.key} className="cl-rq-option rounded-control text-body" data-right={right || undefined} data-review-option={o.key}>
              <span aria-hidden="true" className="cl-rq-key rounded-full text-body-sm font-semibold">
                {o.key}
              </span>
              <span className="sr-only">Option {o.key}: </span>
              <span className="cl-rq-option-body">
                {o.text && <UnderlineText text={o.text} />}
                <QuestionImage key={o.imageUrl ?? "none"} src={o.imageUrl ?? null} alt={optionImageAlt(o.key)} kind="option" zoom />
              </span>
              {right && <span className="cl-rq-correct rounded-badge text-caption font-semibold" data-review-correct="">Correct<span className="sr-only"> answer</span></span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ReviewPanel({
  versionId,
  getItem,
  peek,
  isAdmin,
  position,
  neighbours,
  onSeen,
  onClose,
  onMove,
  onApproved,
  onDecided,
}: {
  versionId: string | null;
  getItem: GetItem;
  /** ADMIN-POLISH: the read WITHOUT the review session (writes no viewed mark) — only to read the neighbours ahead */
  peek: GetItem;
  isAdmin: boolean;
  /** "12 of 196" in the current list */
  position: { at: number; of: number } | null;
  /** the next / previous question ids (read ahead while this one is shown) */
  neighbours: Array<string | null>;
  /** the server confirmed an approval (the list shows it now; the panel moves on after the "Approved" state) */
  onApproved: (versionId: string) => void;
  /** the panel loaded a version an admin can approve (the server wrote its viewed mark) */
  onSeen: (versionId: string) => void;
  onClose: () => void;
  onMove: (dir: 1 | -1) => void;
  onDecided: (versionId: string, to: string | null, say: string) => void;
}) {
  const [item, setItem] = useState<FocusItem | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [checklist, setChecklist] = useState<Partial<QuestionReviewChecklist>>({});
  const [dialog, setDialog] = useState<null | "reject" | "publish" | "edit">(null);
  const [rejectReason, setRejectReason] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [isPending, startTransition] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openRef = useRef<string | null>(versionId);
  openRef.current = versionId;
  const seenRef = useRef(onSeen);
  seenRef.current = onSeen;
  // ADMIN-POLISH item 4: Approve & next feedback, the slide between questions, the drawer's toast, the read-ahead cache
  const [approveState, setApproveState] = useState<ApproveState>("idle");
  const [slide, setSlide] = useState<"" | "cl-rv-out" | "cl-rv-in">("");
  const [toast, setToast] = useState<string | null>(null);
  const cache = useRef(createItemCache<FocusItem>(5));

  /** a loaded version: show it; an admin's approvable version counts as seen (F16 c — the server wrote the mark) */
  const show = useCallback(
    (id: string, data: FocusItem) => {
      setItem(data);
      if (isAdmin && (data.detail.lifecycleStatus === "DRAFT" || data.detail.lifecycleStatus === "IN_REVIEW")) seenRef.current(id);
    },
    [isAdmin],
  );

  /** F14: read the version again after every change (and after a refusal), so the stage and the buttons are current */
  const reload = useCallback(
    (id: string) => {
      getItem(id).then((res) => {
        if (openRef.current !== id || failedMessage(res as Res)) return;
        setChecklist({});
        show(id, (res as { data: FocusItem }).data);
      });
    },
    [getItem, show],
  );

  useEffect(() => {
    setItem(null);
    setLoadError(null);
    setActionError(null);
    setChecklist({});
    setDialog(null);
    setRejectReason("");
    setEditNotes("");
    if (!versionId) return;
    let live = true;
    getItem(versionId).then((res) => {
      if (!live) return;
      const err = failedMessage(res as Res);
      if (err) setLoadError(err);
      else {
        // owner rule (27 Dec 2026): shown only now, after the read WITH the review session answered (never a cached copy)
        cache.current.set(versionId, (res as { data: FocusItem }).data);
        show(versionId, (res as { data: FocusItem }).data);
        setSlide("cl-rv-in");
        requestAnimationFrame(() => {
          headingRef.current?.focus();
          requestAnimationFrame(() => setSlide(""));
        });
      }
    });
    return () => {
      live = false;
      setApproveState("idle");
      setToast(null);
      setSlide("");
    };
  }, [versionId, getItem, show]);

  /** read the neighbours ahead (no session = no viewed mark) and warm their images, so J / K only wait for the session read */
  const nextIds = neighbours.filter((x): x is string => !!x && x !== versionId).join(",");
  useEffect(() => {
    if (!item || !nextIds) return;
    for (const id of nextIds.split(",")) {
      if (cache.current.has(id)) continue;
      peek(id).then((res) => {
        if (failedMessage(res as Res)) return;
        const data = (res as { data: FocusItem }).data;
        cache.current.set(id, data);
        for (const src of [data.detail.imageUrl, ...data.detail.options.map((o) => o.imageUrl)]) if (src && typeof Image !== "undefined") new Image().src = src;
      }).catch(() => undefined);
    }
  }, [item, nextIds, peek]);

  const status = item?.detail.lifecycleStatus ?? null;
  const blocking = item ? item.checks.filter((c) => c.blocking && !c.ok) : [];
  const allTicked = QF_REVIEW_CHECKLIST_ITEMS.every((i) => checklist[i.id] === true);
  /** F16 a: an admin may approve a draft directly; staff approve only what is in review */
  const approvable = status === "IN_REVIEW" || (isAdmin && status === "DRAFT");
  const canApprove = !!item && approvable && allTicked && blocking.length === 0 && !isPending;

  /** one change for version `id`; whatever the outcome, the panel reads the version again (F14) */
  const run = (id: string, fn: () => Promise<Res>, then: () => void) => {
    setActionError(null);
    cache.current.drop(id); // a decision or an edit: a copy read before it is never used again
    startTransition(async () => {
      const err = failedMessage(await fn().catch(() => null));
      if (err) {
        setActionError(err);
        reload(id);
        setApproveState("idle"); // a refusal: the button comes back, the reason is shown — never a success state
      } else then();
    });
  };

  /** the server confirmed the approval: "Approved" with its tick, the list updates, a toast, then the next question slides in */
  const celebrate = (id: string, next: () => void) => {
    setApproveState("done");
    onApproved(id);
    setToast("Approved · opening the next question");
    window.setTimeout(() => {
      if (openRef.current !== id) return;
      setSlide("cl-rv-out");
      window.setTimeout(() => {
        if (openRef.current === id) next();
      }, 200);
    }, 650);
  };
  const sendApproval = (id: string, ticked: QuestionReviewChecklist, via: "button" | "key_A") => {
    setApproveState("busy");
    run(id, () => qfApproveAction(id, ticked, undefined, via) as Promise<Res>, () => celebrate(id, () => onDecided(id, "APPROVED", "Approved. Next question.")));
  };
  const approve = () => {
    if (!versionId || !canApprove) return;
    if (approveState !== "idle") return; // one approval at a time (the button shows Approving… / Approved)
    const ticked = Object.fromEntries(QF_REVIEW_CHECKLIST_ITEMS.map((i) => [i.id, checklist[i.id] === true])) as QuestionReviewChecklist;
    sendApproval(versionId, ticked, "button");
  };
  /** F16 b (admin): key A = all six checks confirmed (ticked on screen, recorded in the audit row) + approve + next */
  const confirmAllAndApprove = () => {
    if (!versionId || !item || !isAdmin || !approvable || blocking.length > 0 || isPending || approveState !== "idle") return;
    const confirmed = Object.fromEntries(QF_REVIEW_CHECKLIST_ITEMS.map((i) => [i.id, true])) as QuestionReviewChecklist;
    setChecklist(confirmed);
    sendApproval(versionId, confirmed, "key_A");
  };
  /** ADMIN-POLISH (owner, 27 Dec 2026): "Tick all" — admin only; it ticks the six on screen and never approves (Approve stays a click) */
  const tickAll = () => {
    if (!isAdmin || !item || !approvable) return;
    setChecklist(Object.fromEntries(QF_REVIEW_CHECKLIST_ITEMS.map((i) => [i.id, true])) as QuestionReviewChecklist);
  };
  const reject = () => {
    if (!versionId || !rejectReason.trim()) return;
    const id = versionId;
    run(id, () => qfRejectAction(id, rejectReason.trim()) as Promise<Res>, () => onDecided(id, null, "Rejected. Next question."));
  };
  const publish = () => {
    if (!versionId || status !== "APPROVED") return;
    const id = versionId;
    run(id, () => qfPublishAction(id) as Promise<Res>, () => onDecided(id, null, "Published. Students can see it now."));
  };
  const sendForReview = () => {
    if (!versionId) return;
    const id = versionId;
    run(id, () => qfSubmitForReviewAction(id) as Promise<Res>, () => {
      onDecided(id, "IN_REVIEW", "Sent for review.");
      reload(id);
    });
  };
  /** edit: in review = a note → request changes → edit → resubmit (the focus review's path); a draft = edit only */
  const saveEdit = (edited: QuestionAuthoringItem) => {
    if (!versionId || !item) return;
    const id = versionId;
    if (status === "IN_REVIEW") {
      if (!editNotes.trim()) {
        setActionError("Write what you changed (a short note) before saving.");
        return;
      }
      run(
        id,
        async () => {
          let res = (await qfRequestChangesAction(id, editNotes.trim())) as Res;
          if (failedMessage(res)) return res;
          res = (await qfEditDraftAction(id, edited)) as Res;
          if (failedMessage(res)) return res;
          return (await qfSubmitForReviewAction(id, "Edited in review")) as Res;
        },
        () => {
          setDialog(null);
          onDecided(id, "IN_REVIEW", "Edited and sent back to review.");
          reload(id);
        },
      );
    } else {
      run(
        id,
        () => qfEditDraftAction(id, edited) as Promise<Res>,
        () => {
          setDialog(null);
          onDecided(id, "DRAFT", "Draft saved.");
          reload(id);
        },
      );
    }
  };

  // keys (only while the panel is open): never while typing, in a dialog or with a modifier
  useEffect(() => {
    if (!versionId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = isTypingTarget(e.target) ? (e.target as HTMLElement) : null; // a ticked checkbox keeps the keys working
      const typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (typing || dialog) return;
      const k = e.key.toLowerCase();
      if (k === "a") {
        e.preventDefault();
        if (isAdmin) confirmAllAndApprove();
        else approve();
      } else if (k === "r" && item && status === "IN_REVIEW") {
        e.preventDefault();
        setDialog("reject");
      } else if (k === "j") {
        e.preventDefault();
        onMove(1);
      } else if (k === "k") {
        e.preventDefault();
        onMove(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const d = item?.detail;
  const hint = !approvable
    ? "J / K next / previous"
    : isAdmin
      ? "Tick your 6 checks, or press A · J/K next/previous · R reject"
      : "Tick your 6 checks, then press A · J/K next/previous · R reject";
  return (
    <StudioDrawer
      open={!!versionId}
      onClose={onClose}
      title="Review question"
      titleAside={position && position.at > 0 ? <span className="text-body-sm text-fg-secondary" data-review-position="">{position.at} of {position.of}</span> : undefined}
      subtitle={
        d ? (
          <span className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5" data-review-tags="">
            <SquareTag tone={stageTone(d.lifecycleStatus)}>{STAGE_LABEL[d.lifecycleStatus] ?? d.lifecycleStatus}</SquareTag>
            <SquareTag tone="muted">
              <span>
                {d.topicName ?? "No topic"} · <span className="capitalize">{d.difficulty}</span>
              </span>
            </SquareTag>
            {(d.pastPaperTag || d.rightPct !== null) && (
              <SquareTag tone="blue">
                {[d.pastPaperTag, d.rightPct !== null ? `${d.rightPct}% right` : null].filter(Boolean).join(" · ")}
              </SquareTag>
            )}
            <SquareTag tone="muted">{ORIGIN_LABEL[d.origin] ?? "Older question"}</SquareTag>
          </span>
        ) : undefined
      }
      wide
      variant="review"
      footer={
        versionId && dialog !== "edit" ? (
          <div className="relative w-full space-y-1.5" data-review-footer="">
            {toast && (
              <p role="status" className="cl-fade-in pointer-events-none absolute bottom-full left-1/2 mb-3 -translate-x-1/2 whitespace-nowrap rounded-control bg-cl-charcoal px-4 py-2 text-body-sm text-cl-white shadow-e2" data-review-toast="">
                {toast}
              </p>
            )}
            {actionError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{actionError}</p>}
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <button type="button" onClick={() => onMove(-1)} aria-label="Previous question (K)" title="Previous (K)" className="focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-body-lg text-fg hover:bg-cl-cloud" data-review-prev="">
                <span aria-hidden="true">‹</span>
              </button>
              <button type="button" onClick={() => onMove(1)} aria-label="Next question (J)" title="Next (J)" className="focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-body-lg text-fg hover:bg-cl-cloud" data-review-next="">
                <span aria-hidden="true">›</span>
              </button>
              <span className="flex-1" />
              {!item && <span className="h-11 w-40 rounded-full bg-ink-100" aria-hidden="true" />}
              {(status === "IN_REVIEW" || status === "DRAFT" || status === "CHANGES_REQUESTED") && (
                <button type="button" onClick={() => setDialog("edit")} className={studioQuietAction}>Edit</button>
              )}
              {status === "IN_REVIEW" && (
                <>
                  <button type="button" onClick={() => setDialog("reject")} title="Reject (R)" className={dangerAction}>
                    Reject
                  </button>
                  <button type="button" onClick={approve} disabled={!canApprove} aria-disabled={approveState !== "idle" || undefined} aria-busy={approveState === "busy"} title="Approve and open the next question (A)" data-approve-state={approveState} className={studioPrimaryAction}>
                    <ApproveLabel state={approveState} />
                  </button>
                </>
              )}
              {status === "DRAFT" && isAdmin && (
                <>
                  <button type="button" onClick={sendForReview} disabled={isPending} className={studioQuietAction}>Send for review</button>
                  <button type="button" onClick={approve} disabled={!canApprove} aria-disabled={approveState !== "idle" || undefined} aria-busy={approveState === "busy"} title="Approve and open the next question (A)" data-approve-state={approveState} className={studioPrimaryAction}>
                    <ApproveLabel state={approveState} />
                  </button>
                </>
              )}
              {status === "DRAFT" && !isAdmin && (
                <button type="button" onClick={sendForReview} disabled={isPending} className={studioPrimaryAction}>Send for review</button>
              )}
              {status === "CHANGES_REQUESTED" && <span className="self-center text-body-sm text-fg-secondary">Edit it to send it back to review.</span>}
              {status === "APPROVED" && (
                <button type="button" onClick={() => setDialog("publish")} disabled={isPending} className={studioPrimaryAction}>Publish…</button>
              )}
            </div>
            <p className="text-right text-caption text-fg-secondary" data-review-hint="">{approvable && allTicked ? "Approves and opens the next question · J/K next/previous · R reject" : hint}</p>
          </div>
        ) : undefined
      }
    >
      {loadError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{loadError}</p>}
      {!item && !loadError && versionId && <ReviewBodySkeleton />}
      {d && item && dialog !== "edit" && (
        <div className={`cl-rv-body space-y-4 ${slide}`} data-review-panel="">
          <h3 ref={headingRef} tabIndex={-1} className="sr-only">
            Question as students see it
          </h3>
          <ReviewQuestionView stem={d.stem} imageUrl={d.imageUrl} options={d.options} correctKey={d.correctKey} />
          {!d.correctKey && <p className="text-body-sm font-semibold text-danger-700">No answer key</p>}
          <section>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h3 className="text-body-sm font-semibold text-cl-charcoal">Explanation</h3>
              {d.explanationIsAi && <SquareTag tone="amber" title="Only staff see this. It goes away when the question is approved.">AI-written · not checked yet</SquareTag>}
            </div>
            <p className="whitespace-pre-wrap rounded-r-control border-l-[3px] border-cl-blue bg-ink-50 px-3 py-2 text-body-sm text-fg"><UnderlineText text={d.explanationMd || "–"} /></p>
          </section>
          {item.otherLanguageStem && (
            <section>
              <h3 className="mb-1 text-body-sm font-semibold text-cl-charcoal">Other language</h3>
              <p className="whitespace-pre-wrap text-body-sm text-fg"><UnderlineText text={item.otherLanguageStem} /></p>
            </section>
          )}
          <section>
            <h3 className="sr-only">Automatic checks</h3>
            <AutoCheckChips checks={item.checks} />
            {blocking.length > 0 && approvable && (
              <p className="mt-1 text-body-sm font-semibold text-danger-700">Approve is blocked: {blocking.map((b) => b.reason).join(" ")}</p>
            )}
          </section>
          {d.reviewNotes && (
            <section>
              <h3 className="mb-1 text-body-sm font-semibold text-cl-charcoal">Reviewer notes</h3>
              <p className="text-body-sm text-fg">{d.reviewNotes}</p>
            </section>
          )}
          {approvable && (
            <fieldset className="cl-rq-checks rounded-card" data-review-checklist="">
              <legend className="sr-only">Your checks</legend>
              <p className="cl-rq-checks-title text-body-sm font-semibold text-fg" aria-hidden="true">Your checks</p>
              {isAdmin && (
                <button type="button" onClick={tickAll} className="focus-ring cl-rq-tick-all inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-body-sm font-semibold text-cl-blue-text hover:bg-cl-blue-tint" data-review-tick-all="">
                  Tick all <kbd className="rounded-badge border border-b-2 border-line bg-surface px-1.5 text-caption font-semibold text-fg">A</kbd>
                </button>
              )}
              <div className="cl-rq-checks-grid grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {QF_REVIEW_CHECKLIST_ITEMS.map((c) => (
                <label key={c.id} title={c.label} className="flex min-h-11 cursor-pointer items-center gap-2 text-body-sm text-fg">
                  <input type="checkbox" checked={checklist[c.id] === true} onChange={(e) => setChecklist((prev) => ({ ...prev, [c.id]: e.target.checked }))} className="size-5 shrink-0" />
                  {CHECK_SHORT[c.id]}
                </label>
              ))}
              </div>
            </fieldset>
          )}
          <TimeSensitiveSwitch key={d.questionId} questionId={d.questionId} initial={d.timeSensitive} />
          {status === "APPROVED" && (
            <p className="text-body-sm text-fg-secondary">Approved and waiting to be published. Publishing makes it visible to students.</p>
          )}
        </div>
      )}

      {d && dialog === "edit" && (
        <div className="space-y-3">
          {status === "IN_REVIEW" && (
            <StudioField label="What did you change? (required)" htmlFor="rq-edit-notes">
              <input id="rq-edit-notes" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className={studioControl} />
            </StudioField>
          )}
          {actionError && <p role="alert" className="text-[14px] font-semibold text-danger-700">{actionError}</p>}
          <DraftEditor detail={d} onCancel={() => setDialog(null)} onSave={saveEdit} isPending={isPending} />
        </div>
      )}

      <Dialog open={dialog === "reject"} onOpenChange={(o) => !o && setDialog((x) => (x === "reject" ? null : x))} title="Reject this question" className="max-w-lg">
        {dialog === "reject" && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              reject();
            }}
          >
            <StudioField label="Reason (required)" htmlFor="rq-reject-reason">
              <textarea id="rq-reject-reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} required className={`${studioControl} py-2`} />
            </StudioField>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} className={studioQuietAction}>Cancel</button>
              <button type="submit" disabled={!rejectReason.trim() || isPending} className={dangerAction}>
                Reject
              </button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog
        open={dialog === "publish"}
        onOpenChange={(o) => !o && setDialog((x) => (x === "publish" ? null : x))}
        title="Publish this question?"
        description="Students will see it in practice and new mock tests. If this replaces a published version, the old one is retired."
        className="max-w-lg"
      >
        {dialog === "publish" && (
          <div className="flex justify-end gap-2" data-review-publish-dialog="">
            <button type="button" onClick={() => setDialog(null)} className={studioQuietAction}>Cancel</button>
            <button
              type="button"
              onClick={() => {
                setDialog(null);
                publish();
              }}
              className={studioPrimaryAction}
            >
              Publish
            </button>
          </div>
        )}
      </Dialog>
    </StudioDrawer>
  );
}

/** the draft editor (moved from the old review queue tab; the same item shape and the same edit action) */
/** PASSAGE-GROUPS P1: one row for a whole passage set ("Set · 5"); it opens the set's drawer */
function SetQueueRow({ item, onOpen }: { item: QuestionReviewQueueItem; onOpen: (passageVersionId: string) => void }) {
  const set = item.passageSet!;
  const label = `${set.title ? `${set.title} · ` : ""}${PASSAGE_KIND_LABEL[set.kind]}`;
  return (
    <tr className="border-b border-line bg-primary-50 last:border-0 hover:bg-primary-100" data-review-set-row="">
      <td className="px-3 py-2 align-top" />
      <td className="max-w-[36rem] px-3 py-2 align-top">
        <button type="button" onClick={() => onOpen(set.passageVersionId)} className="focus-ring block w-full rounded-control text-left">
          <span className="flex flex-wrap items-center gap-2">
            <SquareTag tone="blue">Set · {set.questionCount}</SquareTag>
            <span className="font-semibold text-fg">{set.key}</span>
            <span className="text-fg"><span className="max-md:hidden">· </span>{label}</span>
          </span>
          <span className="mt-0.5 block text-caption text-fg-secondary">
            {item.topicName ?? "No topic"}
            {set.pastPaper ? ` · ${set.pastPaper}` : ""}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1 text-caption text-fg-secondary sm:hidden">
            <SquareTag tone={stageTone(set.lifecycleStatus)}>{STAGE_LABEL[set.lifecycleStatus] ?? set.lifecycleStatus}</SquareTag>
          </span>
        </button>
      </td>
      <td className="hidden whitespace-nowrap px-3 py-2 align-top text-fg-secondary sm:table-cell">
        {ORIGIN_LABEL[item.origin] ?? "Older question"}
        <span className="block text-caption">{fmtDate(item.createdAt)}</span>
      </td>
      <td className="hidden px-3 py-2 align-top sm:table-cell">
        <SquareTag tone={stageTone(set.lifecycleStatus)}>{STAGE_LABEL[set.lifecycleStatus] ?? set.lifecycleStatus}</SquareTag>
      </td>
    </tr>
  );
}

export function DraftEditor({
  detail,
  onCancel,
  onSave,
  isPending,
}: {
  detail: QuestionVersionDetail;
  onCancel: () => void;
  onSave: (item: QuestionAuthoringItem) => void;
  isPending: boolean;
}) {
  const meta = (detail.authoringMetadata || {}) as Record<string, unknown>;
  const [stem, setStem] = useState(detail.stem);
  const [difficulty, setDifficulty] = useState(detail.difficulty);
  const [options, setOptions] = useState(detail.options.map((o) => ({ ...o })));
  // QB-KEY-1: no default key — a missing key stays empty and must be chosen explicitly
  const [correctKey, setCorrectKey] = useState(detail.correctKey ?? "");
  const [explanation, setExplanation] = useState(detail.explanationMd || "");
  // BULK-IMPORT-IMAGES: the saved item is complete, so the images are sent back as they are (or removed on purpose)
  const [imageUrl, setImageUrl] = useState(detail.imageUrl);

  const save = () => {
    const item: QuestionAuthoringItem = {
      clientRef: String(meta.clientRef || "edit"),
      stem,
      language: detail.language === "hi" ? "hi" : "en",
      difficulty: (["easy", "medium", "hard"].includes(difficulty) ? difficulty : "medium") as QuestionAuthoringItem["difficulty"],
      ...(imageUrl ? { question_image_url: imageUrl } : {}),
      options: options.map((o) => ({ key: o.key as QuestionOptionKey, text: o.text, ...(o.imageUrl ? { option_image_url: o.imageUrl } : {}) })),
      correctKey: correctKey as QuestionOptionKey,
      explanationMd: explanation,
      sourceType: (["ORIGINAL", "PYQ", "ADAPTED"].includes(String(meta.sourceType)) ? meta.sourceType : "ORIGINAL") as QuestionAuthoringItem["sourceType"],
    };
    if (meta.distractorRationale) item.distractorRationale = meta.distractorRationale as QuestionAuthoringItem["distractorRationale"];
    if (meta.cognitiveTrap) item.cognitiveTrap = String(meta.cognitiveTrap);
    if (meta.pyq) item.pyq = meta.pyq as QuestionAuthoringItem["pyq"];
    onSave(item);
  };

  return (
    <div className="space-y-3" data-draft-editor="">
      <p className="text-[13px] text-fg-secondary">Saving runs the checks again.</p>
      <StudioField label="Question" htmlFor="de-stem">
        <textarea id="de-stem" value={stem} onChange={(e) => setStem(e.target.value)} rows={4} className={`${studioControl} py-2`} />
      </StudioField>
      {imageUrl && (
        <div className="space-y-2">
          <QuestionImage src={imageUrl} alt={figureAlt()} />
          <button type="button" onClick={() => setImageUrl(null)} className={studioQuietAction}>Remove figure</button>
        </div>
      )}
      <fieldset className="space-y-2">
        <legend className="text-caption font-medium text-cl-slate">Options — mark the correct one</legend>
        {options.map((o, idx) => (
          <div key={o.key} className="flex items-center gap-2">
            <input type="radio" name="de-correct" checked={correctKey === o.key} onChange={() => setCorrectKey(o.key)} aria-label={`Option ${o.key} is correct`} className="size-5 shrink-0" />
            <span aria-hidden="true" className="w-4 text-[13px] font-bold text-fg-secondary">{o.key}</span>
            <input
              value={o.text}
              aria-label={`Option ${o.key}`}
              onChange={(e) => setOptions((prev) => prev.map((p, i) => (i === idx ? { ...p, text: e.target.value } : p)))}
              className={studioControl}
              placeholder={o.imageUrl ? "Image only" : undefined}
            />
            <QuestionImage src={o.imageUrl} alt={optionImageAlt(o.key)} kind="option" className="w-40 shrink-0" />
          </div>
        ))}
      </fieldset>
      <StudioField label="Difficulty" htmlFor="de-difficulty">
        <select id="de-difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)} className={studioControl}>
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="hard">Hard</option>
        </select>
      </StudioField>
      <StudioField label="Explanation (at least 40 characters)" htmlFor="de-explanation">
        <textarea id="de-explanation" value={explanation} onChange={(e) => setExplanation(e.target.value)} rows={4} className={`${studioControl} py-2`} />
      </StudioField>
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={isPending} className={studioPrimaryAction}>{isPending ? "Saving…" : "Save"}</button>
        <button type="button" onClick={onCancel} className={studioQuietAction}>Cancel</button>
      </div>
    </div>
  );
}
