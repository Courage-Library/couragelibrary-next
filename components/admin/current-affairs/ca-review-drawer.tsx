"use client";

import React, { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { AdminCurrentAffairsFullArticle } from "@/types/current-affairs";
import type { CaReviewQueueItem } from "@/types/current-affairs-review";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { StudioField, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { SquareTag, stageTone } from "@/components/admin/questions/question-ui";
import { ApproveLabel, ReviewBodySkeleton, createItemCache, isTypingTarget, type ApproveState } from "@/components/admin/questions/review-polish";
import { Dialog } from "@/components/ui/dialog";
import { CaMcqPanel } from "@/components/admin/current-affairs/ca-mcq-panel";
import {
  CA_IMPORTANCE,
  CA_REVIEW_CATEGORIES,
  CA_REVIEW_CHECKS,
  TIER_LABEL,
  approveBlockers,
  autoChecks,
  buildSavePayload,
  categoryLabel,
  fmtDay,
  initialEventDate,
  isSafeLink,
  isValidEventDate,
  istToday,
  needsSave,
  reviewRecord,
  tickAllChecks,
  type CaAutoCheck,
  type CaReviewChecklist,
  type ReviewEdits,
  type ReviewSource,
} from "@/lib/current-affairs/review-rules";

/**
 * CA-8.2 — the review drawer of Current Affairs › Review (owner-approved mockup, tab "Admin review"; the same pattern as
 * Questions › Review: StudioDrawer, one header row, chips for the automatic checks, the checks ticked by hand, a one-row
 * footer, Approve & next with its spinner and "Approved" only after the server confirmed, J / K read-ahead).
 * Owner 31 Dec: "Your checks" = the label on top, the 3 checks left-aligned under it; on a phone (480 px or narrower)
 * Approve & next is full width on its own bottom row, with previous / next / Edit / Reject on the row above.
 *   · left: the FEED ITEM as stored, untrusted — every value is a plain text node (never HTML, never markdown);
 *   · right: the DRAFT FOR STUDENTS — event date (must be confirmed: a machine draft starts empty, never the feed date)
 *     and category always editable; Edit opens the rest (headline, summary, key points, key facts, importance, exam
 *     relevance, sources);
 *   · Approve & next (A) = the EXISTING calls only: the existing PUT save when anything changed (with every existing
 *     mapping, so nothing is wiped) → the existing submit (a draft) → the existing approve with the 3 checks. Machine
 *     drafts stay DRAFT until this approve; nothing here compiles or publishes (the studio's own step does);
 *   · Reject (R) = the existing archive with a required reason (kept in the audit row); a rejected story never returns.
 */

type Res = { success?: boolean; data?: unknown; error?: { message?: string; errors?: string[] } | string };
export type CaGetDetail = (articleId: string) => Promise<Res>;
type Call = (url: string, method: "POST" | "PUT", body: unknown) => Promise<Res>;

const realCall: Call = (url, method, body) =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then((r) => r.json().catch(() => ({ success: false, error: { message: `The server answered ${r.status}.` } })))
    .catch(() => ({ success: false, error: { message: "No answer came back from the server. Nothing more was sent." } }));

export function errorOf(res: Res | null | undefined): string | null {
  if (res && res.success === true) return null;
  const e = res?.error;
  if (typeof e === "string") return e;
  if (e && Array.isArray(e.errors) && e.errors.length) return `${e.message ? `${e.message} ` : ""}${e.errors.slice(0, 4).join(" ")}`;
  return (e && e.message) || "The action did not complete. Nothing was changed.";
}

const dangerAction =
  "adm-btn-danger focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 text-[14px] font-semibold text-danger-700 hover:bg-danger-50 disabled:cursor-not-allowed disabled:opacity-50";

/** the editable fields of a loaded story (the stored values; the event date per initialEventDate) */
function editsOf(a: AdminCurrentAffairsFullArticle, isMachine: boolean): ReviewEdits {
  const v = a.activeVersion;
  return {
    headline: v.headline || "",
    summaryMd: v.summaryMd || "",
    keyTakeaways: [...(v.keyTakeaways || [])],
    importantFacts: [...(v.importantFacts || [])],
    category: a.category,
    sources: (v.sources || []).map((s) => ({ title: s.title, publisher: s.publisher, url: s.url, tier: s.tier, citationContext: s.citationContext ?? null })),
    eventDate: initialEventDate(String(a.newsDate).slice(0, 10), isMachine),
    importanceTier: a.importanceTier || "MEDIUM",
    examWeights: Object.fromEntries((a.examMappings || []).map((m) => [m.examId, m.relevanceWeight])),
  };
}
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "not a valid address";
  }
};
const lines = (s: string) => s.split("\n");

export function CaCheckChips({ checks }: { checks: CaAutoCheck[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Automatic checks" data-ca-review-checks="">
      {checks.map((c) => (
        <li
          key={c.id}
          className={`inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 text-caption font-semibold ${c.ok ? "bg-success-50 text-success-800" : c.blocking ? "bg-danger-50 text-danger-700" : "bg-warning-50 text-warning-800"}`}
          data-check={c.ok ? "ok" : c.blocking ? "blocking" : "warning"}
          data-check-id={c.id}
        >
          <span aria-hidden="true">{c.ok ? "✓" : c.blocking ? "✕" : "!"}</span>
          <span>{c.label}</span>
          {!c.ok && c.reason && <span className="font-normal">· {c.reason}</span>}
          <span className="sr-only">{c.ok ? " passed" : c.blocking ? " failed, blocks approval" : " warning"}</span>
        </li>
      ))}
    </ul>
  );
}

/** the feed item as stored — text nodes only (the reviewer checks it; students never see this side) */
export function FeedItemPanel({ article, item }: { article: AdminCurrentAffairsFullArticle; item: CaReviewQueueItem }) {
  const v = article.activeVersion;
  return (
    <section aria-labelledby="ca-rv-feed-title" className="space-y-3" data-ca-feed-item="">
      <h3 id="ca-rv-feed-title" className="text-body-sm font-semibold text-fg-secondary">
        {item.isMachine ? "Feed item (untrusted, plain text)" : "Draft as saved (plain text)"}
      </h3>
      <p className="text-body font-semibold text-fg" data-ca-feed-headline="">{v.headline}</p>
      <div className="space-y-1 text-body-sm text-fg-secondary" data-ca-feed-summary="">
        {lines(v.summaryMd || "").map((l, n) => (
          <p key={n} className="whitespace-pre-wrap">{l || "\u00a0"}</p>
        ))}
      </div>
      {v.keyTakeaways.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-body-sm text-fg" data-ca-feed-points="">
          {v.keyTakeaways.map((t, n) => (
            <li key={n}>{t}</li>
          ))}
        </ul>
      )}
      <div className="text-body-sm text-fg-secondary" data-ca-feed-sources="">
        <p className="font-semibold text-fg">Sources</p>
        <ul className="space-y-0.5">
          {v.sources.map((s, n) => (
            <li key={n}>
              {isSafeLink(s.url) ? (
                <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="focus-ring rounded-badge font-medium text-link underline-offset-2 hover:underline">
                  {hostOf(s.url)}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <span className="font-medium text-danger-700">{hostOf(s.url)} (link blocked)</span>
              )}{" "}
              · {s.publisher} · {TIER_LABEL[s.tier] ?? s.tier}
            </li>
          ))}
          {v.sources.length === 0 && <li>No source.</li>}
        </ul>
        {item.isMachine && (
          <p className="mt-1">
            {item.feedName ? `From the feed "${item.feedName}"` : "From the feed"} · feed date {fmtDay(item.newsDate)} (not the event date)
          </p>
        )}
      </div>
    </section>
  );
}

export function CaReviewDrawer({
  item,
  getDetail,
  call = realCall,
  canApprove,
  position,
  neighbours,
  onClose,
  onMove,
  onApproved,
  onDecided,
  onStage,
  nowMs,
}: {
  item: CaReviewQueueItem | null;
  getDetail: CaGetDetail;
  /** the existing routes (only the fixture E2E passes another) */
  call?: Call;
  canApprove: boolean;
  position: { at: number; of: number } | null;
  /** the next / previous story ids (read ahead; the GET writes nothing) */
  neighbours: Array<string | null>;
  onClose: () => void;
  onMove: (dir: 1 | -1) => void;
  /** the server confirmed the approval (the list shows it; the drawer moves on after "Approved") */
  onApproved: (articleId: string) => void;
  onDecided: (articleId: string, to: "APPROVED" | null, say: string) => void;
  /** the story's stage changed without a decision (submitted, then the approve was refused) */
  onStage: (articleId: string, to: "IN_REVIEW") => void;
  nowMs?: number;
}) {
  const articleId = item?.articleId ?? null;
  const [article, setArticle] = useState<AdminCurrentAffairsFullArticle | null>(null);
  const [stored, setStored] = useState<ReviewEdits | null>(null);
  const [edits, setEdits] = useState<ReviewEdits | null>(null);
  const [editing, setEditing] = useState(false);
  const [checks, setChecks] = useState<Partial<CaReviewChecklist>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "reject">(null);
  const [rejectReason, setRejectReason] = useState("");
  const [approveState, setApproveState] = useState<ApproveState>("idle");
  const [slide, setSlide] = useState<"" | "cl-rv-out" | "cl-rv-in">("");
  const [toast, setToast] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const cache = useRef(createItemCache<AdminCurrentAffairsFullArticle>(5));
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openRef = useRef<string | null>(articleId);
  openRef.current = articleId;
  const isMachine = !!item?.isMachine;

  const show = useCallback(
    (a: AdminCurrentAffairsFullArticle) => {
      const e = editsOf(a, isMachine);
      setArticle(a);
      setStored(e);
      setEdits(e);
    },
    [isMachine],
  );

  /** the story is shown only after a FRESH read answered (a read-ahead copy is never shown as it is) */
  useEffect(() => {
    setArticle(null);
    setStored(null);
    setEdits(null);
    setEditing(false);
    setChecks({});
    setLoadError(null);
    setActionError(null);
    setDialog(null);
    setRejectReason("");
    if (!articleId) return;
    let live = true;
    getDetail(articleId).then((res) => {
      if (!live) return;
      const err = errorOf(res);
      if (err || !res.data) setLoadError(err || "The story could not be loaded.");
      else {
        const a = res.data as AdminCurrentAffairsFullArticle;
        cache.current.set(articleId, a);
        show(a);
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
  }, [articleId, getDetail, show]);

  /** read the neighbours ahead (the GET writes nothing: no "viewed" mark exists for current affairs) */
  const nextIds = neighbours.filter((x): x is string => !!x && x !== articleId).join(",");
  useEffect(() => {
    if (!article || !nextIds) return;
    for (const id of nextIds.split(",")) {
      if (cache.current.has(id)) continue;
      getDetail(id)
        .then((res) => {
          if (!errorOf(res) && res.data) cache.current.set(id, res.data as AdminCurrentAffairsFullArticle);
        })
        .catch(() => undefined);
    }
  }, [article, nextIds, getDetail]);

  const reload = useCallback(
    (id: string) => {
      getDetail(id).then((res) => {
        if (openRef.current !== id || errorOf(res) || !res.data) return;
        const a = res.data as AdminCurrentAffairsFullArticle;
        show(a);
        // a refusal after the submit went through (the story is in review now): the list shows the new stage
        if (a.activeVersion.status === "IN_REVIEW") onStage(id, "IN_REVIEW");
      });
    },
    [getDetail, show, onStage],
  );

  /**
   * CA-8.4: a question was linked → read the story again and take ONLY its fresh mappings (the reviewer's unsaved edits
   * stay). The next save sends the question list with the new question in it, so the save never removes it.
   */
  const refreshMappings = useCallback(
    (id: string) => {
      cache.current.drop(id);
      getDetail(id).then((res) => {
        if (openRef.current !== id || errorOf(res) || !res.data) return;
        const a = res.data as AdminCurrentAffairsFullArticle;
        setArticle((cur) => (cur && cur.id === a.id ? { ...cur, questionMappings: a.questionMappings, taxonomyMappings: a.taxonomyMappings, examMappings: a.examMappings, learningMappings: a.learningMappings } : cur));
      });
    },
    [getDetail],
  );

  /** the stage of the loaded VERSION (fresh after every change): approve and submit filter on it */
  const status = article ? article.activeVersion.status : null;
  const draft = edits ?? null;
  const blockers = draft && status ? approveBlockers({ status, canApprove, checks, eventDate: draft.eventDate, draft, similar: item?.similar ?? null, nowMs }) : [];
  /** the reasons beyond "tick your checks" (shown under the checks) */
  const hardBlockers = blockers.filter((b) => b !== "Tick your 3 checks.");
  const approvable = !!article && (status === "DRAFT" || status === "IN_REVIEW") && canApprove;
  const ready = approvable && blockers.length === 0 && !isPending && approveState === "idle";

  const set = <K extends keyof ReviewEdits>(k: K, v: ReviewEdits[K]) => setEdits((e) => (e ? { ...e, [k]: v } : e));
  const setSource = (n: number, patch: Partial<ReviewSource>) => setEdits((e) => (e ? { ...e, sources: e.sources.map((s, i) => (i === n ? { ...s, ...patch } : s)) } : e));

  /** one change for story `id`; a refusal shows its reason and the story is read again (never a success state) */
  const run = (id: string, fn: () => Promise<Res | null>, then: () => void) => {
    setActionError(null);
    cache.current.drop(id);
    startTransition(async () => {
      const err = errorOf(await fn().catch(() => null));
      if (err) {
        setActionError(err);
        setApproveState("idle");
        reload(id);
      } else then();
    });
  };

  const celebrate = (id: string) => {
    setApproveState("done");
    onApproved(id);
    setToast("Approved · opening the next story");
    window.setTimeout(() => {
      if (openRef.current !== id) return;
      setSlide("cl-rv-out");
      window.setTimeout(() => {
        if (openRef.current === id) onDecided(id, "APPROVED", "Approved. Next story.");
      }, 200);
    }, 650);
  };

  /** Approve & next: existing save (if changed) → existing submit (a draft) → existing approve with the 3 checks */
  const sendApproval = (ticked: Partial<CaReviewChecklist>, via: "button" | "key_A") => {
    if (!article || !draft || !stored || !articleId) return;
    const id = articleId;
    const versionId = article.activeVersion.id;
    const wasDraft = status === "DRAFT";
    const save = needsSave(stored, draft);
    const payload = buildSavePayload(
      {
        slug: article.slug,
        newsDate: String(article.newsDate).slice(0, 10),
        importanceTier: article.importanceTier,
        examRelevanceNotes: article.activeVersion.examRelevanceNotes || {},
        taxonomyMappings: article.taxonomyMappings,
        examMappings: article.examMappings,
        learningMappings: article.learningMappings,
        questionMappings: article.questionMappings,
      },
      draft,
    );
    const base = `/api/admin/current-affairs/articles/${encodeURIComponent(id)}`;
    setApproveState("busy");
    run(
      id,
      async () => {
        if (save) {
          const r = await call(base, "PUT", { versionId, ...payload });
          if (errorOf(r)) return r;
        }
        if (wasDraft) {
          const r = await call(`${base}/submit`, "POST", { versionId });
          if (errorOf(r)) return r;
        }
        return call(`${base}/approve`, "POST", { versionId, review: reviewRecord(ticked, true, via) });
      },
      () => celebrate(id),
    );
  };
  const approve = () => {
    if (!ready) return;
    sendApproval(checks, "button");
  };
  /** key A (as the approved mockup says): ticks the 3 checks and approves — still blocked by every other rule */
  const tickAndApprove = () => {
    if (!approvable || !draft || !status || isPending || approveState !== "idle") return;
    const all = tickAllChecks();
    setChecks(all);
    if (approveBlockers({ status, canApprove, checks: all, eventDate: draft.eventDate, draft, similar: item?.similar ?? null, nowMs }).length > 0) return;
    sendApproval(all, "key_A");
  };
  const reject = () => {
    if (!articleId || !rejectReason.trim()) return;
    const id = articleId;
    run(
      id,
      () => call(`/api/admin/current-affairs/articles/${encodeURIComponent(id)}/archive`, "POST", { reject: true, reason: rejectReason.trim() }),
      () => {
        setDialog(null);
        onDecided(id, null, "Rejected. Next story.");
      },
    );
  };

  // keys while the drawer is open: never while typing, in the reject dialog or with a modifier
  useEffect(() => {
    if (!articleId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || dialog) return;
      const t = isTypingTarget(e.target) ? (e.target as HTMLElement) : null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const k = e.key.toLowerCase();
      if (k === "a") {
        e.preventDefault();
        tickAndApprove();
      } else if (k === "r" && approvable) {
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

  const checksNow = draft ? autoChecks(draft, item?.similar ?? null) : [];
  const hint = !approvable ? "J / K next / previous" : ready ? "Approves and opens the next story · J/K next/previous · R reject" : "Tick your 3 checks, or press A · J/K next/previous · R reject";

  return (
    <StudioDrawer
      open={!!articleId}
      onClose={onClose}
      title="Review story"
      titleAside={position && position.at > 0 ? <span className="text-body-sm text-fg-secondary" data-ca-review-position="">{position.at} of {position.of} waiting</span> : undefined}
      subtitle={
        item ? (
          <span className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5" data-ca-review-tags="">
            <SquareTag tone={stageTone(item.status)}>{item.status === "IN_REVIEW" ? "In review" : "Draft"}</SquareTag>
            <SquareTag tone="blue">{categoryLabel(draft?.category ?? item.category)}</SquareTag>
            <SquareTag tone="muted">{item.isMachine ? `From the feed · ${fmtDay(item.createdAt)}` : "Staff draft"}</SquareTag>
          </span>
        ) : undefined
      }
      wide
      variant="ca-review"
      footer={
        articleId ? (
          <div className="relative w-full space-y-1.5" data-ca-review-footer="">
            {toast && (
              <p role="status" className="cl-fade-in pointer-events-none absolute bottom-full left-1/2 mb-3 -translate-x-1/2 whitespace-nowrap rounded-control bg-cl-charcoal px-4 py-2 text-body-sm text-cl-white shadow-e2" data-ca-review-toast="">
                {toast}
              </p>
            )}
            {actionError && <p role="alert" className="text-body-sm font-semibold text-danger-700" data-ca-review-error="">{actionError}</p>}
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <button type="button" onClick={() => onMove(-1)} aria-label="Previous story (K)" title="Previous (K)" className="focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-body-lg text-fg hover:bg-cl-cloud" data-ca-review-prev="">
                <span aria-hidden="true">‹</span>
              </button>
              <button type="button" onClick={() => onMove(1)} aria-label="Next story (J)" title="Next (J)" className="focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-line bg-surface text-body-lg text-fg hover:bg-cl-cloud" data-ca-review-next="">
                <span aria-hidden="true">›</span>
              </button>
              <span className="flex-1" />
              {!article && !loadError && <span className="h-11 w-40 rounded-full bg-ink-100" aria-hidden="true" />}
              {article && (status === "DRAFT" || status === "IN_REVIEW") && (
                <button type="button" onClick={() => setEditing((x) => !x)} aria-pressed={editing} className={studioQuietAction} data-ca-review-edit="">
                  {editing ? "Done editing" : "Edit"}
                </button>
              )}
              {approvable && (
                <>
                  <button type="button" onClick={() => setDialog("reject")} title="Reject (R)" className={dangerAction} data-ca-review-reject="">
                    Reject
                  </button>
                  <button type="button" onClick={approve} disabled={!ready} aria-disabled={approveState !== "idle" || undefined} aria-busy={approveState === "busy"} title="Approve and open the next story (A)" data-approve-state={approveState} className={`${studioPrimaryAction} justify-center max-[481px]:basis-full`} data-ca-review-approve="">
                    <ApproveLabel state={approveState} />
                  </button>
                </>
              )}
              {article && !canApprove && <span className="self-center text-body-sm text-fg-secondary">You can review; approving needs the publish permission.</span>}
            </div>
            <p className="text-right text-caption text-fg-secondary" data-ca-review-hint="">{hint}</p>
          </div>
        ) : undefined
      }
    >
      {loadError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{loadError}</p>}
      {!article && !loadError && articleId && <ReviewBodySkeleton />}
      {article && item && draft && (
        <div className={`cl-rv-body ${slide}`} data-ca-review-panel="">
          <h3 ref={headingRef} tabIndex={-1} className="sr-only">
            Story to review
          </h3>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="space-y-4 rounded-card border border-line bg-ink-50 p-4">
              <FeedItemPanel article={article} item={item} />
              <section>
                <h3 className="sr-only">Automatic checks</h3>
                <CaCheckChips checks={checksNow} />
                {item.similar && (
                  <p className="mt-2 text-body-sm text-warning-800" data-ca-similar="">
                    Similar story on {fmtDay(item.similar.newsDate)}: <span className="font-semibold">{item.similar.headline}</span>. Merging is not available; if it is the same event, reject this one.
                  </p>
                )}
              </section>
            </div>
            <section aria-labelledby="ca-rv-draft-title" className="space-y-3" data-ca-draft="">
              <h3 id="ca-rv-draft-title" className="text-body-sm font-semibold text-fg-secondary">Draft for students (editable)</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <StudioField label="Event date (required)" htmlFor="ca-rv-date">
                  <input id="ca-rv-date" type="date" value={draft.eventDate} max={istToday(nowMs)} onChange={(e) => set("eventDate", e.target.value)} className={studioControl} aria-describedby="ca-rv-date-note" data-ca-event-date="" />
                </StudioField>
                <StudioField label="Category" htmlFor="ca-rv-category">
                  <select id="ca-rv-category" value={draft.category} onChange={(e) => set("category", e.target.value)} className={studioControl} data-ca-category="">
                    {CA_REVIEW_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{categoryLabel(c)}</option>
                    ))}
                  </select>
                </StudioField>
              </div>
              <p id="ca-rv-date-note" className="text-caption text-fg-secondary">
                {draft.eventDate && !isValidEventDate(draft.eventDate, nowMs)
                  ? "Enter a real date, not in the future."
                  : item.isMachine && !draft.eventDate
                    ? `Feed date ${fmtDay(item.newsDate)} is not confirmed. Enter the date the event happened.`
                    : item.isMachine
                      ? `Feed date was ${fmtDay(item.newsDate)}. Check that the event happened on the date you entered.`
                      : "Check the date the event happened."}
              </p>
              {editing ? (
                <DraftEditor draft={draft} article={article} set={set} setSource={setSource} setEdits={setEdits} />
              ) : (
                <DraftView draft={draft} article={article} />
              )}
              {item.feedback && <p className="rounded-control bg-warning-50 px-3 py-2 text-body-sm text-warning-800">Earlier note: {item.feedback}</p>}
              <CaMcqPanel article={article} onLinked={() => articleId && refreshMappings(articleId)} />

              {approvable && (
                <fieldset className="cl-rq-checks rounded-card" data-ca-review-checklist="">
                  <legend className="sr-only">Your checks</legend>
                  <p className="cl-rq-checks-title text-body-sm font-semibold text-fg" aria-hidden="true">Your checks</p>
                  <div className="cl-rq-checks-grid grid grid-cols-1 gap-x-4">
                    {CA_REVIEW_CHECKS.map((c) => (
                      <label key={c.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-body-sm text-fg">
                        <input type="checkbox" checked={checks[c.id] === true} onChange={(e) => setChecks((p) => ({ ...p, [c.id]: e.target.checked }))} className="size-5 shrink-0" data-ca-check={c.id} />
                        {c.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {approvable && hardBlockers.length > 0 && (
                <ul className="space-y-0.5 text-body-sm font-semibold text-danger-700" data-ca-review-blockers="">
                  {hardBlockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}
              <p className="text-caption text-fg-secondary">Approved stories are published from the Studio (compile + publish). Nothing is published from this screen.</p>
            </section>
          </div>
        </div>
      )}

      <Dialog open={dialog === "reject"} onOpenChange={(o) => !o && setDialog(null)} title="Reject this story" className="max-w-lg">
        {dialog === "reject" && (
          <form
            className="space-y-3"
            data-ca-reject-dialog=""
            onSubmit={(e) => {
              e.preventDefault();
              reject();
            }}
          >
            <p className="text-body-sm text-fg-secondary">The story is archived with your reason. It does not come back to review and students never see it.</p>
            <StudioField label="Reason (required)" htmlFor="ca-rv-reject-reason">
              <textarea id="ca-rv-reject-reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} required maxLength={1000} className={`${studioControl} py-2`} />
            </StudioField>
            {actionError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{actionError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} className={studioQuietAction}>Cancel</button>
              <button type="submit" disabled={!rejectReason.trim() || isPending} className={dangerAction}>Reject</button>
            </div>
          </form>
        )}
      </Dialog>
    </StudioDrawer>
  );
}

/** the draft as students will read it (text nodes only) */
function DraftView({ draft, article }: { draft: ReviewEdits; article: AdminCurrentAffairsFullArticle }) {
  const box = "rounded-control border border-line px-3 py-2 text-body-sm text-fg";
  return (
    <div className="space-y-2" data-ca-draft-view="">
      <p className={`${box} font-semibold`} data-ca-draft-headline="">{draft.headline}</p>
      <ul className={`${box} list-disc space-y-0.5 pl-7`} aria-label="Key points">
        {draft.keyTakeaways.map((t, n) => (
          <li key={n}>{t}</li>
        ))}
      </ul>
      {draft.importantFacts.length > 0 && (
        <div className={box}>
          <p className="font-semibold">Key facts</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {draft.importantFacts.map((f, n) => (
              <li key={n}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      <p className={box}>
        Importance: {CA_IMPORTANCE.find((i) => i.key === draft.importanceTier)?.label ?? "Medium"} · Exams:{" "}
        {article.examMappings.length ? article.examMappings.map((m) => `${m.examTitle || "Exam"} (${(draft.examWeights[m.examId] ?? m.relevanceWeight).toLowerCase()})`).join(", ") : "none mapped"}
      </p>
      <p className={box}>
        Sources: {draft.sources.map((s) => `${s.publisher || hostOf(s.url)} (Tier ${String(s.tier).slice(5)})`).join(" · ") || "none"}
      </p>
    </div>
  );
}

/** Edit: every field the existing save writes; the mappings travel with the save as they are */
function DraftEditor({
  draft,
  article,
  set,
  setSource,
  setEdits,
}: {
  draft: ReviewEdits;
  article: AdminCurrentAffairsFullArticle;
  set: <K extends keyof ReviewEdits>(k: K, v: ReviewEdits[K]) => void;
  setSource: (n: number, patch: Partial<ReviewSource>) => void;
  setEdits: React.Dispatch<React.SetStateAction<ReviewEdits | null>>;
}) {
  return (
    <div className="space-y-3" data-ca-draft-editor="">
      <StudioField label="Headline" htmlFor="ca-rv-headline">
        <input id="ca-rv-headline" value={draft.headline} onChange={(e) => set("headline", e.target.value)} maxLength={300} className={studioControl} />
      </StudioField>
      <StudioField label="Summary (at least 50 characters)" htmlFor="ca-rv-summary">
        <textarea id="ca-rv-summary" value={draft.summaryMd} onChange={(e) => set("summaryMd", e.target.value)} rows={3} className={`${studioControl} py-2`} />
      </StudioField>
      <StudioField label="Key points (one per line)" htmlFor="ca-rv-points">
        <textarea id="ca-rv-points" value={draft.keyTakeaways.join("\n")} onChange={(e) => set("keyTakeaways", e.target.value.split("\n"))} rows={4} className={`${studioControl} py-2`} />
      </StudioField>
      <StudioField label="Key facts (one per line)" htmlFor="ca-rv-facts">
        <textarea id="ca-rv-facts" value={draft.importantFacts.join("\n")} onChange={(e) => set("importantFacts", e.target.value.split("\n"))} rows={3} className={`${studioControl} py-2`} />
      </StudioField>
      <StudioField label="Importance" htmlFor="ca-rv-importance">
        <select id="ca-rv-importance" value={draft.importanceTier} onChange={(e) => set("importanceTier", e.target.value)} className={studioControl}>
          {CA_IMPORTANCE.map((i) => (
            <option key={i.key} value={i.key}>{i.label}</option>
          ))}
        </select>
      </StudioField>
      <fieldset className="space-y-2">
        <legend className="text-caption font-medium text-cl-slate">Exam relevance</legend>
        {article.examMappings.length === 0 && <p className="text-body-sm text-fg-secondary">No exam mapped.</p>}
        {article.examMappings.map((m) => (
          <div key={m.examId} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-body-sm text-fg">{m.examTitle || "Exam"}</span>
            <select aria-label={`Relevance for ${m.examTitle || "this exam"}`} value={draft.examWeights[m.examId] ?? m.relevanceWeight} onChange={(e) => set("examWeights", { ...draft.examWeights, [m.examId]: e.target.value })} className={`${studioControl} w-36`}>
              {CA_IMPORTANCE.map((i) => (
                <option key={i.key} value={i.key}>{i.label}</option>
              ))}
            </select>
          </div>
        ))}
      </fieldset>
      <fieldset className="space-y-2" data-ca-sources-editor="">
        <legend className="text-caption font-medium text-cl-slate">Sources (at least one Tier 1, 2 or 3)</legend>
        {draft.sources.map((s, n) => (
          <div key={n} className="grid grid-cols-1 gap-2 rounded-control border border-line p-2 sm:grid-cols-2">
            <input aria-label={`Source ${n + 1} title`} value={s.title} onChange={(e) => setSource(n, { title: e.target.value })} placeholder="Title" className={studioControl} />
            <input aria-label={`Source ${n + 1} publisher`} value={s.publisher} onChange={(e) => setSource(n, { publisher: e.target.value })} placeholder="Publisher" className={studioControl} />
            <input aria-label={`Source ${n + 1} link`} value={s.url} onChange={(e) => setSource(n, { url: e.target.value })} placeholder="https://…" className={studioControl} />
            <div className="flex gap-2">
              <select aria-label={`Source ${n + 1} tier`} value={String(s.tier)} onChange={(e) => setSource(n, { tier: e.target.value })} className={studioControl}>
                {(["TIER_1", "TIER_2", "TIER_3", "TIER_4"] as const).map((t) => (
                  <option key={t} value={t}>{TIER_LABEL[t]}</option>
                ))}
              </select>
              <button type="button" onClick={() => setEdits((e) => (e ? { ...e, sources: e.sources.filter((_, i) => i !== n) } : e))} className={studioQuietAction} aria-label={`Remove source ${n + 1}`}>
                Remove
              </button>
            </div>
          </div>
        ))}
        <button type="button" onClick={() => setEdits((e) => (e ? { ...e, sources: [...e.sources, { title: "", publisher: "", url: "", tier: "TIER_1", citationContext: null }] } : e))} className={studioQuietAction}>
          Add a source
        </button>
      </fieldset>
    </div>
  );
}
