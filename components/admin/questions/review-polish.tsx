"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import type { AutoCheck } from "@/lib/question-factory/auto-checks";
import { FAST_REVIEW_MAX } from "@/lib/question-factory/fast-review";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * ADMIN-POLISH (owner-approved mockup "Admin review polish", 27 Dec 2026) — the parts of Questions › Review that hold no
 * review rule of their own: the publish runner (one EXISTING bulk publish call per question, so the counter only moves on a
 * real server answer), the copy, the small item cache behind J / K, and the drawer's presentational pieces. Every decision
 * still goes through components/admin/questions/review-queue.tsx and the guarded server actions it calls.
 */

type Res = { success?: boolean; ok?: boolean; error?: unknown; message?: unknown; code?: unknown; errorCode?: unknown; data?: unknown };
export type PublishFailure = { id: string; message: string };
export type PublishRun = { done: string[]; failed: PublishFailure[]; stopped: PublishFailure | null };

/** at most this many per run (the server refuses a larger batch whole; one call per question stays under it) */
export const PUBLISH_RUN_MAX = FAST_REVIEW_MAX;

const AUTH_CODES = new Set(["UNAUTHORIZED", "FORBIDDEN", "QF_ADMIN_ONLY", "QF_ACTOR_REQUIRED"]);

/** a refusal of the whole call because of who is asking (signed out, no permission, not an admin): the run stops there */
export function isAuthRefusal(res: Res | null | undefined): boolean {
  if (!res || res.success === true) return false;
  return [res.code, res.errorCode, res.error].some((v) => typeof v === "string" && AUTH_CODES.has(v));
}

function messageOf(res: Res | null | undefined, fallback: string): string {
  const m = res && (typeof res.message === "string" ? res.message : typeof res.error === "string" && !AUTH_CODES.has(res.error) ? res.error : null);
  return m || fallback;
}

/**
 * Publishes `ids` one at a time through `publishOne` (the existing qfBulkPublishAction, called with ONE id). A question
 * counts as published only when the server's answer lists it in `done`; anything else is listed with its reason.
 * The run STOPS at the first sign-in / permission refusal (or when no answer comes back: the session may have ended) —
 * the rest are not sent and stay approved. `onAnswer(n)` is called after each real server answer (n = answers so far).
 */
export async function publishOneByOne(
  ids: string[],
  publishOne: (ids: string[]) => Promise<Res>,
  onAnswer?: (answered: number, run: PublishRun) => void,
  /** checked before each question is sent: false = the dialog was closed, nothing more is sent (the rest stay approved) */
  shouldContinue: () => boolean = () => true,
): Promise<PublishRun> {
  if (ids.length > PUBLISH_RUN_MAX) throw new Error(`At most ${PUBLISH_RUN_MAX} questions per run.`);
  const run: PublishRun = { done: [], failed: [], stopped: null };
  for (let i = 0; i < ids.length; i++) {
    if (!shouldContinue()) break;
    const id = ids[i];
    const res = (await publishOne([id]).catch(() => null)) as Res | null;
    if (!res) {
      run.stopped = { id, message: "No answer came back from the server (your session may have ended). Nothing more was sent." };
      break;
    }
    if (res.success !== true) {
      const message = messageOf(res, "Not published.");
      if (isAuthRefusal(res)) {
        run.stopped = { id, message };
        break;
      }
      run.failed.push({ id, message });
    } else {
      const data = (res.data ?? {}) as { done?: unknown; failed?: unknown };
      const done = Array.isArray(data.done) ? (data.done as string[]) : [];
      const failed = Array.isArray(data.failed) ? (data.failed as PublishFailure[]) : [];
      if (done.includes(id)) run.done.push(id);
      else run.failed.push({ id, message: failed.find((f) => f.id === id)?.message || "Not published." });
    }
    onAnswer?.(i + 1, run);
  }
  return run;
}

// ------------------------------------------------------------------------------------------------------------- copy
export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
export const publishTitle = (n: number) => `Publish ${n} approved ${plural(n, "question", "questions")}?`;
export function publishBody(n: number, skipped: number): string {
  const lead = `Students will see ${plural(n, "it", "them")} in practice and new mock tests.`;
  if (!skipped) return lead;
  return `${lead} ${skipped} selected ${plural(skipped, "question isn't", "questions aren't")} approved yet and will be skipped.`;
}
/** "Publish all 12 approved" · over the cap: "Publish 50 of 51 approved" (the first 50; run again for the rest) */
export const publishAllLabel = (total: number) => (total > PUBLISH_RUN_MAX ? `Publish ${PUBLISH_RUN_MAX} of ${total} approved` : `Publish all ${total} approved`);
export function selectionNote(approved: number, notApproved: number): string {
  if (approved === 0) return notApproved ? `none approved yet, nothing can be published` : "";
  if (!notApproved) return "all approved";
  return `${approved} approved will publish, ${notApproved} not approved will be skipped`;
}
export const KEEP_OPEN = "Keep this window open until it finishes. If you close it, the rest stay approved and you can publish them again.";

// ------------------------------------------------------------------------------------------------------- item cache
/**
 * The J / K cache: the last few questions read in the background (WITHOUT the review session, so no "viewed" mark is
 * written for a question nobody opened). Owner rule (27 Dec 2026): a cached question is never shown as it is — the panel
 * shows a question only after the read WITH the session answers (that read writes the mark and is the fresh copy), and a
 * question is dropped from the cache after approve / reject / edit.
 */
export function createItemCache<T>(max = 5) {
  const m = new Map<string, T>();
  return {
    get: (id: string) => m.get(id),
    has: (id: string) => m.has(id),
    set(id: string, v: T) {
      m.delete(id);
      m.set(id, v);
      while (m.size > max) m.delete(m.keys().next().value as string);
    },
    drop: (id: string) => void m.delete(id),
    keys: () => [...m.keys()],
  };
}

/** keys work only when the focus is not in a text field (or a select / an editable box) */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? "")) && !(el.tagName === "INPUT" && ["checkbox", "radio", "button"].includes((el as HTMLInputElement).type));
}

// -------------------------------------------------------------------------------------------------- presentational
/** a count that changed gives a small bump (off under reduced motion) */
export function BumpCount({ value }: { value: number }) {
  const [bump, setBump] = useState(0);
  const last = useRef(value);
  useEffect(() => {
    if (last.current !== value) setBump((b) => b + 1);
    last.current = value;
  }, [value]);
  return (
    <span key={bump} className={`inline-block tabular-nums ${bump ? "cl-bump" : ""}`} data-bump-count="">
      {value}
    </span>
  );
}

/**
 * ADMIN-POLISH-2 item 3: true while the sticky element is pinned to the top of its scroll area. The element sticks at
 * 1 px above the scroll area's top edge, so once pinned its first pixel is clipped: the observer sees it cut off at the top.
 * The observer's root is the nearest scrolling ancestor (in the admin shell that is #admin-content, which starts below
 * the top bar; measured against the window the pinned bar would never look cut off).
 */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

export function useStuck<T extends HTMLElement>(ref: React.RefObject<T | null>, on: boolean): boolean {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setStuck(e.intersectionRatio < 1 && e.boundingClientRect.top < e.intersectionRect.top), { root: scrollParent(el), threshold: [1] });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, on]);
  return on && stuck;
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex min-w-6 items-center justify-center rounded-badge border border-b-2 border-line bg-surface px-1.5 text-caption font-semibold text-fg">{children}</kbd>;
}

/**
 * ADMIN-POLISH-2 item 6 (owner, 28 Dec 2026): a passed check shows a short name; a failed one keeps the server's label and
 * its detail (the reason, or the duplicate count with its Bank links).
 */
export const CHECK_CHIP_SHORT: Partial<Record<AutoCheck["id"], string>> = {
  answer_key: "Answer key",
  explanation: "Explanation",
  topic_mapped: "Topic mapped",
  no_duplicate: "No duplicate",
  difficulty_set: "Difficulty",
};
export const chipLabel = (c: AutoCheck) => (c.ok ? (CHECK_CHIP_SHORT[c.id] ?? c.label) : c.label);

/** the automatic checks as one row of small chips: green when passed, red (blocking) or amber with the reason */
export function AutoCheckChips({ checks }: { checks: AutoCheck[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Automatic checks" data-review-checks="">
      {checks.map((c) => (
        <li
          key={c.id}
          className={`inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 text-caption font-semibold ${c.ok ? "bg-success-50 text-success-800" : c.blocking ? "bg-danger-50 text-danger-700" : "bg-warning-50 text-warning-800"}`}
          data-check={c.ok ? "ok" : c.blocking ? "blocking" : "warning"}
        >
          <span aria-hidden="true">{c.ok ? "✓" : "✕"}</span>
          <span>{chipLabel(c)}</span>
          {!c.ok && <span className="font-normal">· {c.chip ?? c.reason}</span>}
          {!c.ok && c.matchIds && c.matchIds.length > 0 && <MatchLinks ids={c.matchIds} />}
          <span className="sr-only">{c.ok ? " passed" : c.blocking ? " failed, blocks approval" : " warning"}</span>
        </li>
      ))}
    </ul>
  );
}

/** DUP-KEY-OPTIONS: the matched questions as Bank links (a new tab), at most MATCH_LINKS_MAX, then "+N more" */
export const MATCH_LINKS_MAX = 5;
function MatchLinks({ ids }: { ids: string[] }) {
  const shown = ids.slice(0, MATCH_LINKS_MAX);
  return (
    <span className="inline-flex flex-wrap items-center gap-1 font-normal" data-duplicate-links="">
      {shown.map((id, n) => (
        <a key={id} href={`/admin/questions?question=${encodeURIComponent(id)}`} target="_blank" rel="noopener noreferrer" className="focus-ring rounded-badge underline" data-duplicate-link="">
          #{n + 1}
          <span className="sr-only"> matching question {n + 1} in the Bank (opens in a new tab)</span>
        </a>
      ))}
      {ids.length > shown.length && <span>+{ids.length - shown.length} more</span>}
    </span>
  );
}

/** the body's place-holder while the next question loads: the shape of a question and its four options */
export function ReviewBodySkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading the question" data-review-skeleton="">
      <Skeleton shape="text" lines={2} />
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
      <Skeleton shape="text" lines={2} />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}

export type ApproveState = "idle" | "busy" | "done";
/** the label of Approve & next: a spinner while the server works, the tick only after it confirmed */
export function ApproveLabel({ state }: { state: ApproveState }) {
  if (state === "busy")
    return (
      <span className="inline-flex items-center gap-2" data-approve-state="busy">
        <span aria-hidden="true" className="size-3.5 motion-safe:animate-spin rounded-full border-2 border-cl-white/50 border-t-cl-white" />
        Approving…
      </span>
    );
  if (state === "done")
    return (
      <span className="inline-flex items-center gap-1.5" data-approve-state="done">
        <Check aria-hidden="true" className="cl-tick-pop size-4" />
        Approved
      </span>
    );
  return <span data-approve-state="idle">Approve &amp; next</span>;
}

// ------------------------------------------------------------------------------------------------ publish progress
const RING_R = 28;
const RING_C = 2 * Math.PI * RING_R;

/** step 2: the ring, "N of M" and the bar — they move only when a server answer arrives */
export function PublishRunning({ answered, total }: { answered: number; total: number }) {
  const p = total ? answered / total : 0;
  return (
    <div data-publish-step="progress">
      <div className="flex items-center gap-4">
        <svg viewBox="0 0 64 64" className="size-16 shrink-0" aria-hidden="true">
          <circle cx="32" cy="32" r={RING_R} fill="none" strokeWidth="6" className="stroke-line" />
          <circle
            cx="32"
            cy="32"
            r={RING_R}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            className="origin-center -rotate-90 stroke-cl-blue motion-safe:transition-[stroke-dashoffset] motion-safe:duration-(--dur-enter) motion-safe:ease-standard"
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (1 - p)}
          />
        </svg>
        <div className="min-w-0">
          <p className="text-h3 font-semibold tabular-nums text-fg" aria-live="polite" data-publish-count="">
            {answered} of {total}
          </p>
          <p className="text-body-sm text-fg-secondary">{KEEP_OPEN}</p>
        </div>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Published so far" aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered} aria-valuetext={`${answered} of ${total}`}>
        <div className="h-full origin-left bg-cl-blue motion-safe:transition-transform motion-safe:duration-(--dur-enter) motion-safe:ease-standard" style={{ transform: `scaleX(${p})` }} />
      </div>
    </div>
  );
}

/**
 * ADMIN-POLISH-2 item 2 (owner, 28 Dec 2026): "Approve N you've opened" is ONE server call (qfApproveAllSeenAction: the
 * server checks each id and answers once, at the end). So step 2 shows a turning ring and "Approving N…" — no counter and
 * no bar, because nothing real could move them before that one answer arrives.
 */
export function ApproveSeenRunning({ total }: { total: number }) {
  return (
    <div className="flex items-center gap-4" data-approve-seen-step="progress">
      <svg viewBox="0 0 64 64" className="size-16 shrink-0" aria-hidden="true">
        <circle cx="32" cy="32" r={RING_R} fill="none" strokeWidth="6" className="stroke-line" />
        <circle cx="32" cy="32" r={RING_R} fill="none" strokeWidth="6" strokeLinecap="round" className="origin-center stroke-cl-blue motion-safe:animate-spin" strokeDasharray={RING_C} strokeDashoffset={RING_C * 0.72} />
      </svg>
      <div className="min-w-0" role="status">
        <p className="text-h3 font-semibold text-fg" data-approve-seen-count="">
          Approving {total}…
        </p>
        <p className="text-body-sm text-fg-secondary">The server checks each question. The result shows here when it answers.</p>
      </div>
    </div>
  );
}

/**
 * step 3 of "Approve N you've opened": "N approved ✓", then how many were not approved; `children` is the list of those
 * questions with their reasons (rendered by review-queue.tsx with its shared stemOf, gate UNDERLINE-RENDER U-07)
 */
export function ApproveSeenDone({ done, failed, children }: { done: number; failed: number; children?: React.ReactNode }) {
  return (
    <div className="space-y-3" data-approve-seen-step="done">
      <div className="flex items-center gap-4">
        <span className={`flex size-16 shrink-0 items-center justify-center rounded-full ${done ? "bg-success-50 text-success-700" : "bg-ink-100 text-fg-secondary"}`} aria-hidden="true">
          <Check className="cl-tick-pop size-8" strokeWidth={2.4} />
        </span>
        <div>
          <p className="text-body-lg font-semibold text-fg" data-approve-seen-result="">
            {done} approved{done ? " ✓" : ""}
          </p>
          <p className="text-body-sm text-fg-secondary">{done ? `${plural(done, "It is", "They are")} ready to publish.` : "Nothing was approved."}</p>
        </div>
      </div>
      {failed > 0 && (
        <div className="space-y-2" data-approve-seen-failed="">
          <p className="rounded-control bg-warning-50 px-3 py-2 text-body-sm text-warning-800">
            <span className="font-semibold">{failed} could not be approved.</span> Nothing changed for {plural(failed, "it", "them")}.
          </p>
          {children}
        </div>
      )}
    </div>
  );
}

/** step 3: "N published ✓", then whatever could not be published with its reason (and why the run stopped, if it did) */
export function PublishDone({ run, notSent, stemOf }: { run: PublishRun; notSent: number; stemOf: (id: string) => string }) {
  const n = run.done.length;
  const problems = run.failed.length;
  return (
    <div className="space-y-3" data-publish-step="done">
      <div className="flex items-center gap-4">
        <span className={`flex size-16 shrink-0 items-center justify-center rounded-full ${n ? "bg-success-50 text-success-700" : "bg-ink-100 text-fg-secondary"}`} aria-hidden="true">
          <Check className="cl-tick-pop size-8" strokeWidth={2.4} />
        </span>
        <div>
          <p className="text-body-lg font-semibold text-fg" data-publish-result="">
            {n} published{n ? " ✓" : ""}
          </p>
          <p className="text-body-sm text-fg-secondary">{n ? `${plural(n, "It is", "They are")} live for students now.` : "Nothing was published."}</p>
        </div>
      </div>
      {run.stopped && (
        <div role="alert" className="rounded-control bg-danger-50 px-3 py-2 text-body-sm text-danger-700" data-publish-stopped="">
          <p className="font-semibold">Stopped: {run.stopped.message}</p>
          <p>
            {notSent} {plural(notSent, "question was", "questions were")} not published. {plural(notSent, "It stays", "They stay")} approved; sign in again and publish {plural(notSent, "it", "them")} again.
          </p>
        </div>
      )}
      {problems > 0 && (
        <div className="space-y-2" data-publish-failed="">
          <p className="rounded-control bg-warning-50 px-3 py-2 text-body-sm text-warning-800">
            <span className="font-semibold">
              {problems} could not be published.
            </span>{" "}
            {plural(problems, "It stays", "They stay")} approved; fix and publish again.
          </p>
          <ul className="max-h-40 divide-y divide-line overflow-y-auto rounded-control border border-line text-body-sm">
            {run.failed.map((f) => (
              <li key={f.id} className="px-3 py-2 text-fg">
                <span className="font-semibold">{stemOf(f.id)}</span>: {f.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
