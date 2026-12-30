"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import type { CaReviewQueueItem } from "@/types/current-affairs-review";
import { StudioField, StudioPageHeader, StudioPanel, studioControl, studioQuietAction } from "@/components/admin/studio/studio-page";
import { SquareTag, stageTone } from "@/components/admin/questions/question-ui";
import { ReviewStageTabs } from "@/components/admin/questions/review-filter-bar";
import { BumpCount, Kbd, useStuck } from "@/components/admin/questions/review-polish";
import { CA_REVIEW_CATEGORIES, categoryLabel, fmtDay } from "@/lib/current-affairs/review-rules";
import { CaReviewDrawer, type CaGetDetail } from "@/components/admin/current-affairs/ca-review-drawer";

/**
 * CA-8.2 — Current Affairs › Review (owner-approved mockup "Current Affairs (review-first)", tab "Admin review"; the
 * Questions › Review pattern: pill tabs with counts, one compact filter bar, a sticky toolbar, rows that open the review
 * drawer, J / K between stories). The stories waiting for a decision (DRAFT / IN_REVIEW), newest first, filtered by
 * category, source tier and flags. Every decision is made in the drawer through the EXISTING routes; nothing here
 * publishes (approved stories go to the studio's compile + publish).
 */
type Stage = "all" | "draft" | "review";
const STAGES: Array<{ key: Stage; label: string }> = [
  { key: "all", label: "Waiting" },
  { key: "draft", label: "Drafts" },
  { key: "review", label: "In review" },
];
type TierFilter = "ANY" | "T1" | "T12" | "T4ONLY";
const TIER_FILTERS: Array<{ key: TierFilter; label: string }> = [
  { key: "ANY", label: "Any source" },
  { key: "T1", label: "Has a Tier 1 source" },
  { key: "T12", label: "Best source Tier 1–2" },
  { key: "T4ONLY", label: "Tier 4 only (blocked)" },
];
type Flag = "feed" | "similar" | "changes";
const FLAGS: Array<{ key: Flag; label: string }> = [
  { key: "feed", label: "From the feed" },
  { key: "similar", label: "Similar story" },
  { key: "changes", label: "Changes requested" },
];
const inStage = (s: Stage, status: string) => (s === "all" ? true : s === "review" ? status === "IN_REVIEW" : status === "DRAFT");
const passesTier = (f: TierFilter, i: CaReviewQueueItem) =>
  f === "ANY" ? true : f === "T1" ? i.sourceTiers.includes("TIER_1") : f === "T12" ? i.bestTier === 1 || i.bestTier === 2 : i.tier4Only;
const passesFlag = (f: Flag, i: CaReviewQueueItem) => (f === "feed" ? i.isMachine : f === "similar" ? !!i.similar : !!i.feedback);
const fmtAdded = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "–" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
};

const readDetail: CaGetDetail = (id) =>
  fetch(`/api/admin/current-affairs/articles/${encodeURIComponent(id)}`)
    .then((r) => r.json())
    .catch(() => ({ success: false, error: { message: "The story could not be loaded. Try again." } }));

export function CaReviewQueue({
  items: initialItems,
  loadError,
  canApprove,
  getDetail = readDetail,
  initialOpenId = null,
}: {
  items: CaReviewQueueItem[];
  loadError: string | null;
  /** current_affairs.publish (the server checks it again on every call) */
  canApprove: boolean;
  /** reads one story (default: the existing guarded GET) */
  getDetail?: CaGetDetail;
  initialOpenId?: string | null;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [stage, setStage] = useState<Stage>("all");
  const [category, setCategory] = useState("ALL");
  const [tier, setTier] = useState<TierFilter>("ANY");
  const [flags, setFlags] = useState<Set<Flag>>(new Set());
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [announce, setAnnounce] = useState("");
  const [keysOpen, setKeysOpen] = useState(false);
  /** decided in this visit: approved rows stay (tinted) until a filter changes; the count feeds the toolbar */
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const [stay, setStay] = useState<Set<string>>(new Set());
  const nextAfter = useRef(new Map<string, string | null>());
  const barRef = useRef<HTMLDivElement>(null);

  const query = search.trim().toLowerCase();
  const passes = useCallback(
    (i: CaReviewQueueItem) =>
      (category === "ALL" || i.category === category) && passesTier(tier, i) && [...flags].every((f) => passesFlag(f, i)) && (!query || i.headline.toLowerCase().includes(query)),
    [category, tier, flags, query],
  );
  const waiting = useMemo(() => items.filter((i) => !approved.has(i.articleId)), [items, approved]);
  const counts = useMemo(() => {
    const c: Record<Stage, number> = { all: waiting.length, draft: 0, review: 0 };
    for (const i of waiting) {
      if (i.status === "IN_REVIEW") c.review++;
      else c.draft++;
    }
    return c;
  }, [waiting]);
  const shown = useMemo(() => waiting.filter((i) => inStage(stage, i.status) && passes(i)), [waiting, stage, passes]);
  const listed = useMemo(() => items.filter((i) => (!approved.has(i.articleId) && inStage(stage, i.status) && passes(i)) || stay.has(i.articleId)), [items, approved, stage, passes, stay]);
  const shownIds = shown.map((i) => i.articleId);
  const openItem = items.find((i) => i.articleId === openId) ?? null;

  useEffect(() => {
    setStay((prev) => (prev.size ? new Set() : prev));
  }, [stage, category, tier, flags, query]);

  const neighbour = useCallback(
    (id: string, dir: 1 | -1) => {
      const at = shownIds.indexOf(id);
      if (at < 0) return shownIds[0] ?? null;
      return shownIds[at + dir] ?? null;
    },
    [shownIds],
  );
  const toggleFlag = (f: Flag) =>
    setFlags((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  const barStuck = useStuck(barRef, true);
  const filtered = category !== "ALL" || tier !== "ANY" || flags.size > 0 || !!query;

  return (
    <div className="max-w-7xl space-y-4 pb-16" data-ca-review="">
      <StudioPageHeader
        title="Review"
        description="Stories waiting for a decision: drafts from the feed and from staff. Check each one against its official source, confirm the event date, then approve or reject."
        actions={
          <Link href="/admin/current-affairs" className={studioQuietAction} data-ca-review-studio-link="">
            Open the Studio to publish
          </Link>
        }
      />
      {loadError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{loadError}</p>}
      <p className="sr-only" aria-live="polite">{announce}</p>

      <ReviewStageTabs stages={STAGES} counts={counts} selected={stage} onSelect={setStage} />

      <div className="space-y-2" data-ca-review-filter-bar="">
        <div className="flex flex-wrap items-end gap-2 rounded-card border border-line bg-surface p-3">
          <StudioField label="Search" htmlFor="ca-rq-search" className="min-w-56 flex-1">
            <span className="relative block">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-secondary" />
              <input id="ca-rq-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search headlines" className={`${studioControl} pl-9`} />
            </span>
          </StudioField>
          <StudioField label="Category" htmlFor="ca-rq-category">
            <select id="ca-rq-category" value={category} onChange={(e) => setCategory(e.target.value)} className={studioControl} data-ca-filter-category="">
              <option value="ALL">All categories</option>
              {CA_REVIEW_CATEGORIES.map((c) => (
                <option key={c} value={c}>{categoryLabel(c)}</option>
              ))}
            </select>
          </StudioField>
          <StudioField label="Source tier" htmlFor="ca-rq-tier">
            <select id="ca-rq-tier" value={tier} onChange={(e) => setTier(e.target.value as TierFilter)} className={studioControl} data-ca-filter-tier="">
              {TIER_FILTERS.map((t) => (
                <option key={t.key} value={t.key}>{t.label}</option>
              ))}
            </select>
          </StudioField>
          <div role="group" aria-label="Flags" className="flex flex-wrap gap-1.5 self-end" data-ca-filter-flags="">
            {FLAGS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={flags.has(f.key)}
                onClick={() => toggleFlag(f.key)}
                className="focus-ring min-h-10 rounded-full border border-line bg-surface px-3 text-body-sm text-fg hover:bg-cl-cloud aria-pressed:border-transparent aria-pressed:bg-cl-blue-tint aria-pressed:font-semibold aria-pressed:text-cl-blue-text"
              >
                {f.label}
              </button>
            ))}
          </div>
          <button type="button" aria-expanded={keysOpen} aria-controls="ca-rq-keys" onClick={() => setKeysOpen((o) => !o)} className="focus-ring min-h-10 self-end rounded-control border border-line bg-surface px-3 text-body-sm font-medium text-fg hover:bg-cl-cloud">
            Shortcuts
          </button>
        </div>
        <div id="ca-rq-keys" hidden={!keysOpen} className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-body-sm text-fg-secondary">
          <span><Kbd>A</Kbd> ticks your 3 checks and approves</span>
          <span><Kbd>R</Kbd> reject</span>
          <span><Kbd>J</Kbd> next</span>
          <span><Kbd>K</Kbd> previous</span>
          <span>Keys work while a story is open and you are not typing.</span>
        </div>
      </div>

      <div ref={barRef} className={`cl-rq-bar ${barStuck ? "rounded-b-card" : "rounded-card"} flex flex-wrap items-center justify-between gap-3 px-4 py-3`} role="region" aria-label="Review progress" data-stuck={barStuck || undefined} data-ca-review-bar="">
        <p className="text-body-sm text-fg">
          <span className="font-semibold"><BumpCount value={shown.length} /> {filtered ? "match" : "waiting"}</span>
          {filtered && <span className="text-fg-secondary"> · {waiting.length} waiting in all</span>}
          {approved.size > 0 && (
            <span className="text-fg-secondary" data-ca-review-approved="">
              {" "}
              · <BumpCount value={approved.size} /> approved this visit
            </span>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {shown.length > 0 && (
            <button type="button" onClick={() => setOpenId(shown[0].articleId)} className={studioQuietAction} data-ca-review-start="">
              Review from the newest
            </button>
          )}
          {filtered && (
            <button type="button" onClick={() => { setCategory("ALL"); setTier("ANY"); setFlags(new Set()); setSearch(""); }} className={studioQuietAction}>
              Clear filters
            </button>
          )}
        </div>
      </div>

      {listed.length === 0 ? (
        <StudioPanel className="text-center">
          <p className="text-body font-semibold text-fg">Nothing here.</p>
          <p className="text-body-sm text-fg-secondary">{waiting.length === 0 ? "No story is waiting for review. New drafts from the feed appear here." : "No story matches these filters."}</p>
        </StudioPanel>
      ) : (
        <div id="rq-list" className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full border-collapse text-left text-body-sm sm:min-w-[42rem]" data-ca-review-table="">
            <caption className="sr-only">Stories waiting for review, newest first</caption>
            <thead className="border-b border-line bg-ink-50 text-caption font-medium text-cl-slate">
              <tr>
                <th scope="col" className="px-3 py-2">Story</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Sources</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Added</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Status</th>
              </tr>
            </thead>
            <tbody>
              {listed.map((i) => {
                const done = approved.has(i.articleId);
                return (
                  <tr key={i.articleId} className={`border-b border-line last:border-0 ${done ? "bg-success-50" : "hover:bg-ink-50"} ${openId === i.articleId ? "bg-cl-blue-tint" : ""}`} data-ca-review-row="" data-row-state={done ? "decided" : undefined}>
                    <td className="max-w-[40rem] px-3 py-3 align-top">
                      <button type="button" onClick={() => setOpenId(i.articleId)} className="focus-ring block w-full rounded-control text-left">
                        <span className="line-clamp-2 font-semibold text-fg">{i.headline}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-caption text-fg-secondary">
                          <SquareTag tone="blue">{categoryLabel(i.category)}</SquareTag>
                          <span>{i.isMachine ? `${i.feedName ? `Feed: ${i.feedName}` : "From the feed"} · feed date ${fmtDay(i.newsDate)}` : `Staff draft · ${fmtDay(i.newsDate)}`}</span>
                          {i.similar && <SquareTag tone="amber">Similar story {fmtDay(i.similar.newsDate)}</SquareTag>}
                          {i.feedback && <SquareTag tone="amber">Changes requested</SquareTag>}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-1 text-caption text-fg-secondary sm:hidden">
                          <SquareTag tone={done ? "violet" : stageTone(i.status)}>{done ? "Approved" : i.status === "IN_REVIEW" ? "In review" : "Draft"}</SquareTag>
                          {i.tier4Only ? <SquareTag tone="red">Tier 4 only</SquareTag> : <span>Best source Tier {i.bestTier}</span>}
                        </span>
                      </button>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-3 align-top sm:table-cell">
                      {i.tier4Only ? <SquareTag tone="red">Tier 4 only</SquareTag> : <span className="text-fg">Tier {i.bestTier}</span>}
                      <span className="block text-caption text-fg-secondary">{i.sourceTiers.length} source{i.sourceTiers.length === 1 ? "" : "s"}</span>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-3 align-top text-fg-secondary sm:table-cell">{fmtAdded(i.createdAt)}</td>
                    <td className="hidden px-3 py-3 align-top sm:table-cell">
                      <SquareTag tone={done ? "violet" : stageTone(i.status)}>{done ? "Approved" : i.status === "IN_REVIEW" ? "In review" : "Draft"}</SquareTag>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <CaReviewDrawer
        item={openItem}
        getDetail={getDetail}
        canApprove={canApprove}
        position={openId ? { at: shownIds.indexOf(openId) + 1, of: shownIds.length } : null}
        neighbours={openId ? [neighbour(openId, 1), neighbour(openId, -1)] : []}
        onClose={() => setOpenId(null)}
        onMove={(dir) => openId && setOpenId(neighbour(openId, dir) ?? openId)}
        onApproved={(id) => {
          // the server confirmed: fix the next story now, then show the change (counts, the tinted row)
          nextAfter.current.set(id, neighbour(id, 1) ?? neighbour(id, -1));
          setStay((prev) => new Set(prev).add(id));
          setApproved((prev) => new Set(prev).add(id));
        }}
        onStage={(id, to) => setItems((prev) => prev.map((i) => (i.articleId === id ? { ...i, status: to } : i)))}
        onDecided={(id, to, say) => {
          const fixed = nextAfter.current.has(id);
          const nextId = fixed ? (nextAfter.current.get(id) ?? null) : (neighbour(id, 1) ?? neighbour(id, -1));
          nextAfter.current.delete(id);
          if (to === null) setItems((prev) => prev.filter((i) => i.articleId !== id));
          setAnnounce(say);
          setOpenId(nextId);
          router.refresh();
        }}
      />
    </div>
  );
}
