"use client";

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronRight, MoreHorizontal, Plus, Search, Tag } from "lucide-react";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import {
  StudioEmpty,
  StudioField,
  StudioPageHeader,
  StudioPanel,
  StudioStatStrip,
  studioControl,
  studioPrimaryAction,
  studioQuietAction,
  type StudioStat,
  tileClass,
  tileLabelClass,
  tileNumberClass,
} from "@/components/admin/studio/studio-page";
import { cn } from "@/components/ui/cn";
import { normalizeTaxonomyName } from "@/lib/taxonomy/normalize";
import {
  HISTORY_LABELS,
  descendantCounts,
  hasPublishedLesson,
  hasQuestionColumn,
  hiddenByDefault,
  missingHindiName,
  type NodeHistoryEntry,
  type NodeUsage,
} from "@/lib/taxonomy/node-panel";
import {
  MERGE_CONFIRM_WORD,
  MERGE_REASON_MIN,
  PROJECTED_NODE_TYPES,
  SUBJECT_TYPES,
  SUBJECT_TYPE_LABELS,
  allowedChildTypes,
  slugifyTaxonomyName,
  type SubjectType,
  type TaxonomyAlias,
  type TaxonomyNodeType,
  type TaxonomyTreeNode,
} from "@/services/taxonomy/taxonomy.rules";
import {
  addTaxonomyAliasAction,
  createTaxonomyNodeAction,
  loadTaxonomyNodeInfoAction,
  mergeTaxonomyNodesAction,
  moveTaxonomyNodeAction,
  removeTaxonomyAliasAction,
  renameTaxonomyNodeAction,
  reorderTaxonomyNodesAction,
  setTaxonomyNodeActiveAction,
  setTaxonomyNodeInternalAction,
  setTaxonomyLessonAtTopicAction,
  updateTaxonomyDetailsAction,
} from "@/app/(site)/admin/taxonomy/actions";

/**
 * ADMIN-UX-10 master tree (owner design, decision 146): one subject at a time (pill tabs); a compact tree on the left (name, Hindi
 * name, small signs only — indent shows the level); the selected node's panel on the right (path, names, counts, lesson,
 * aliases, details, actions). Order changes only in Reorder mode (↑ ↓, Save order / Cancel). Move, merge and make inactive
 * each ask in the page and show what they affect. The database enforces every rule (CA-1); this screen explains them.
 * Counts for ONE node load when it is selected (≤ 3 queries) — never per row.
 */

interface Props {
  tree: TaxonomyTreeNode[];
  aliases: TaxonomyAlias[];
  loadError: string | null;
  /** MASTER-TREE UX: node id → its node lesson state (absent = no lesson) */
  lessonStatus: Record<string, "DRAFT" | "PUBLISHED">;
  /** screenshot fixture only: panel data and a starting state (the admin page passes none of these) */
  fixture?: {
    usage?: Record<string, NodeUsage>;
    history?: Record<string, NodeHistoryEntry[]>;
    subjectId?: string;
    selectedId?: string;
    reorder?: boolean;
    panelMode?: PanelMode;
  };
}

type Result = { success: boolean; error?: string };
type Filter = "all" | "nolesson" | "nohindi" | "inactive";
type PanelMode = "move" | "merge" | "inactive" | "history" | "aliases" | null;

const LEVEL_NAME: Record<TaxonomyNodeType, string> = {
  SUBJECT: "Subject",
  TOPIC: "Topic",
  SUBTOPIC: "Subtopic",
  CONCEPT: "Concept",
  DOMAIN: "Legacy domain",
  METHOD: "Legacy method",
};
const LEVEL_NOUN: Record<TaxonomyNodeType, string> = {
  SUBJECT: "subject",
  TOPIC: "topic",
  SUBTOPIC: "subtopic",
  CONCEPT: "concept",
  DOMAIN: "domain",
  METHOD: "method",
};
const FILTERS: Filter[] = ["all", "nolesson", "nohindi", "inactive"];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function flatten(list: TaxonomyTreeNode[], out: TaxonomyTreeNode[] = []): TaxonomyTreeNode[] {
  list.forEach((n) => {
    out.push(n);
    flatten(n.children, out);
  });
  return out;
}

function descendantIds(node: TaxonomyTreeNode, out = new Set<string>()): Set<string> {
  node.children.forEach((c) => {
    out.add(c.id);
    descendantIds(c, out);
  });
  return out;
}

/** The node's ancestors' names + its own: "Quantitative Aptitude › Percentage › Successive change" */
function namePath(node: TaxonomyTreeNode, byId: Map<string, TaxonomyTreeNode>): string[] {
  const out: string[] = [];
  for (let cur: TaxonomyTreeNode | undefined = node, hop = 0; cur && hop < 8; cur = cur.parentId ? byId.get(cur.parentId) : undefined, hop++) out.unshift(cur.name);
  return out;
}

export function TaxonomyManager({ tree, aliases, loadError, lessonStatus, fixture }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const all = useMemo(() => flatten(tree), [tree]);
  const byId = useMemo(() => new Map(all.map((n) => [n.id, n])), [all]);
  const subjects = useMemo(() => tree.filter((n) => n.nodeType === "SUBJECT"), [tree]);
  const aliasesByNode = useMemo(() => {
    const m = new Map<string, TaxonomyAlias[]>();
    aliases.forEach((a) => m.set(a.nodeId, [...(m.get(a.nodeId) || []), a]));
    return m;
  }, [aliases]);

  const [subjectId, setSubjectId] = useState<string | null>(() => fixture?.subjectId ?? subjects.find((s) => !hiddenByDefault(s))?.id ?? subjects[0]?.id ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(fixture?.selectedId ?? null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [creating, setCreating] = useState<{ parentId: string | null; parentType: TaxonomyNodeType | null } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // REORDER MODE: ↑ ↓ exist only here; the new order is a draft until "Save order"
  const [reordering, setReordering] = useState(Boolean(fixture?.reorder));
  const [draftOrder, setDraftOrder] = useState<Record<string, string[]>>({});
  const [announce, setAnnounce] = useState("");
  // the selected node's counts (loaded on selection — one node, ≤ 3 queries) and history (loaded when opened)
  const [usage, setUsage] = useState<Record<string, NodeUsage>>(() => fixture?.usage ?? {});
  const [usageError, setUsageError] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, NodeHistoryEntry[]>>(() => fixture?.history ?? {});

  const subject = subjectId ? byId.get(subjectId) || null : null;
  const selected = selectedId ? byId.get(selectedId) || null : null;
  const panelNode = selected ?? subject;
  const inSubject = useMemo(() => (subject ? flatten(subject.children) : []), [subject]);

  useEffect(() => {
    const id = panelNode?.id;
    if (!id || usage[id]) return;
    let live = true;
    setUsageError(null);
    loadTaxonomyNodeInfoAction(id, "usage").then((r) => {
      if (!live) return;
      if (r.success && r.data.usage) setUsage((prev) => ({ ...prev, [id]: r.data.usage as NodeUsage }));
      else setUsageError(r.success ? "Could not load where this is used." : r.error);
    });
    return () => {
      live = false;
    };
  }, [panelNode?.id, usage]);

  const stats: StudioStat[] = useMemo(() => {
    const live = inSubject.filter((n) => (n.nodeType === "TOPIC" || n.nodeType === "SUBTOPIC") && !hiddenByDefault(n));
    const aliasCount = [subject, ...inSubject].filter((n): n is TaxonomyTreeNode => Boolean(n) && !hiddenByDefault(n as TaxonomyTreeNode)).reduce((s, n) => s + (aliasesByNode.get(n.id)?.length || 0), 0);
    return [
      { key: "NODES", label: "Topics · subtopics", value: live.length },
      { key: "LESSON", label: "Have a lesson", value: live.filter((n) => hasPublishedLesson(lessonStatus[n.id])).length },
      { key: "NO_HINDI", label: "Missing a Hindi name", value: live.filter(missingHindiName).length },
      { key: "ALIASES", label: "Aliases", value: aliasCount },
    ];
  }, [inSubject, subject, aliasesByNode, lessonStatus]);
  const topicCount = inSubject.filter((n) => n.nodeType === "TOPIC" && !hiddenByDefault(n)).length;
  const subtopicCount = inSubject.filter((n) => n.nodeType === "SUBTOPIC" && !hiddenByDefault(n)).length;

  // which rows show: the filter (inactive + merged hidden by default), then Find (name, Hindi name, alias); ancestors stay
  const visible = useMemo(() => {
    const needle = normalizeTaxonomyName(query);
    const chainHidden = (n: TaxonomyTreeNode): boolean => {
      for (let cur: TaxonomyTreeNode | undefined = n; cur && cur.id !== subjectId; cur = cur.parentId ? byId.get(cur.parentId) : undefined) if (hiddenByDefault(cur)) return true;
      return false;
    };
    const passes = (n: TaxonomyTreeNode) => {
      if (filter === "all") return !chainHidden(n);
      if (filter === "inactive") return hiddenByDefault(n);
      if (filter === "nohindi") return missingHindiName(n) && !chainHidden(n);
      return !chainHidden(n) && !n.isInternal && !hasPublishedLesson(lessonStatus[n.id]);
    };
    const keep = new Set<string>();
    inSubject.forEach((n) => {
      if (!passes(n)) return;
      if (needle) {
        const hay = [n.name, n.nameHi || "", ...(aliasesByNode.get(n.id) || []).map((a) => a.alias)].map(normalizeTaxonomyName);
        if (!hay.some((h) => h.includes(needle))) return;
      }
      for (let cur: TaxonomyTreeNode | undefined = n; cur && cur.id !== subjectId; cur = cur.parentId ? byId.get(cur.parentId) : undefined) keep.add(cur.id);
    });
    return keep;
  }, [inSubject, query, filter, byId, aliasesByNode, lessonStatus, subjectId]);
  const narrowed = Boolean(query.trim()) || filter !== "all";

  const run = (fn: () => Promise<Result>, okText: string, after?: () => void) => {
    startTransition(async () => {
      const res = await fn();
      if (res.success) {
        setMessage({ kind: "ok", text: okText });
        setUsage({});
        setHistory({});
        after?.();
        router.refresh();
      } else {
        setMessage({ kind: "error", text: res.error || "The change could not be saved." });
      }
    });
  };

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const orderOf = (parent: TaxonomyTreeNode): TaxonomyTreeNode[] => {
    const ids = draftOrder[parent.id];
    if (!ids) return parent.children;
    return ids.map((id) => byId.get(id)).filter((n): n is TaxonomyTreeNode => Boolean(n));
  };

  // ↑ ↓ swap with the previous / next VISIBLE sibling; hidden (inactive) siblings keep their places in the full list
  const moveInDraft = (node: TaxonomyTreeNode, delta: -1 | 1) => {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (!parent) return;
    const ids = orderOf(parent).map((n) => n.id);
    const at = ids.indexOf(node.id);
    let to = at + delta;
    while (to >= 0 && to < ids.length && !visible.has(ids[to])) to += delta;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    setDraftOrder((prev) => ({ ...prev, [parent.id]: ids }));
    const shown = ids.filter((id) => visible.has(id));
    setAnnounce(`${node.name} moved ${delta < 0 ? "up" : "down"}: ${shown.indexOf(node.id) + 1} of ${shown.length}.`);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-reorder="${delta < 0 ? "up" : "down"}"][data-node="${node.id}"]`)?.focus());
  };

  const changedParents = Object.entries(draftOrder).filter(([pid, ids]) => {
    const p = byId.get(pid);
    return p && p.children.map((c) => c.id).join() !== ids.join();
  });

  const saveOrder = () =>
    run(
      async () => {
        for (const [pid, ids] of changedParents) {
          const r = await reorderTaxonomyNodesAction(pid, ids);
          if (!r.success) return r;
        }
        return { success: true };
      },
      changedParents.length ? "Order saved." : "No order changes to save.",
      () => {
        setDraftOrder({});
        setReordering(false);
      }
    );

  const cancelReorder = () => {
    setDraftOrder({});
    setReordering(false);
    setAnnounce("Reorder cancelled; nothing was changed.");
  };

  const choose = (id: string) => {
    setSelectedId(id);
    setMessage(null);
  };

  const renderNodes = (nodes: TaxonomyTreeNode[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      if (!visible.has(node.id)) return null;
      const kids = orderOf(node).filter((c) => visible.has(c.id));
      const open = narrowed || expanded.has(node.id);
      const aliasCount = aliasesByNode.get(node.id)?.length || 0;
      const published = hasPublishedLesson(lessonStatus[node.id]);
      const shownSiblings = nodes.filter((s) => visible.has(s.id));
      const pos = shownSiblings.indexOf(node);
      const isSelected = selectedId === node.id;
      return (
        <li key={node.id} data-tree-node={node.id}>
          <div
            className={`flex min-h-10 items-center gap-1 rounded-control pr-1 ${isSelected ? "bg-primary-50" : "hover:bg-ink-50"} ${hiddenByDefault(node) ? "opacity-60" : ""}`}
            style={{ paddingLeft: `${depth * 18}px` }}
          >
            <button
              type="button"
              onClick={() => toggle(node.id)}
              disabled={kids.length === 0 || narrowed}
              aria-expanded={kids.length > 0 ? open : undefined}
              aria-label={`${open ? "Collapse" : "Expand"} ${node.name}`}
              className="focus-ring inline-flex size-8 shrink-0 items-center justify-center rounded-control text-fg-secondary disabled:invisible"
            >
              {open ? <ChevronDown aria-hidden="true" className="size-4" /> : <ChevronRight aria-hidden="true" className="size-4" />}
            </button>
            {reordering ? (
              <span className="flex min-w-0 flex-1 items-baseline gap-2 px-1 py-1.5">
                <span className="truncate text-[14px] font-semibold text-fg">{node.name}</span>
                {node.nameHi && <span className="truncate text-[13px] text-fg-secondary">{node.nameHi}</span>}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setSelectedId(node.id)}
                aria-current={isSelected ? "true" : undefined}
                className="focus-ring flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-control px-1 text-left"
              >
                <span className="truncate text-[14px] font-semibold text-fg">{node.name}</span>
                {node.nameHi && <span className="truncate text-[13px] text-fg-secondary">{node.nameHi}</span>}
                <span className="ml-auto flex shrink-0 items-center gap-2 pl-2" data-row-signs="">
                  {published && (
                    <span className="inline-flex items-center" title="Lesson published">
                      <span aria-hidden="true" className="inline-block size-2 rounded-full bg-success-600" />
                      <span className="sr-only">Lesson published</span>
                    </span>
                  )}
                  {aliasCount > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-[12px] text-fg-secondary" title={plural(aliasCount, "alias", "aliases")}>
                      <Tag aria-hidden="true" className="size-3" />
                      {aliasCount}
                      <span className="sr-only"> {aliasCount === 1 ? "alias" : "aliases"}</span>
                    </span>
                  )}
                  {node.isInternal && <span className="rounded-[3px] border border-line bg-ink-50 px-1 text-[11px] font-semibold text-fg-secondary">Internal</span>}
                  {hiddenByDefault(node) && <span className="text-[12px] font-semibold text-danger-700">{node.mergedInto ? "Merged" : "Inactive"}</span>}
                </span>
              </button>
            )}
            {reordering && (
              <span className="flex shrink-0 items-center">
                <button
                  type="button"
                  data-reorder="up"
                  data-node={node.id}
                  aria-label={`Move ${node.name} up`}
                  disabled={isPending || pos === 0}
                  onClick={() => moveInDraft(node, -1)}
                  className="focus-ring inline-flex size-10 items-center justify-center rounded-control text-fg-secondary hover:bg-ink-100 disabled:opacity-30"
                >
                  <ArrowUp aria-hidden="true" className="size-4" />
                </button>
                <button
                  type="button"
                  data-reorder="down"
                  data-node={node.id}
                  aria-label={`Move ${node.name} down`}
                  disabled={isPending || pos === shownSiblings.length - 1}
                  onClick={() => moveInDraft(node, 1)}
                  className="focus-ring inline-flex size-10 items-center justify-center rounded-control text-fg-secondary hover:bg-ink-100 disabled:opacity-30"
                >
                  <ArrowDown aria-hidden="true" className="size-4" />
                </button>
              </span>
            )}
          </div>
          {open && kids.length > 0 && <ul className="space-y-0.5">{renderNodes(orderOf(node), depth + 1)}</ul>}
        </li>
      );
    });

  const shownSubjects = subjects.filter((s) => filter === "inactive" || !hiddenByDefault(s) || s.id === subjectId);

  return (
    <div className="space-y-5">
      <StudioPageHeader
        title="Master tree"
        description="One library every exam maps into: subject, topic, subtopic, concept. Names, aliases, order, move and merge."
        actions={
          <button type="button" className={studioQuietAction} aria-pressed={reordering} disabled={!subject || reordering} onClick={() => (setReordering(true), setSelectedId(null))}>
            Reorder
          </button>
        }
        primary={
          <button type="button" className={studioPrimaryAction} disabled={!subject || reordering} onClick={() => subject && setCreating({ parentId: subject.id, parentType: "SUBJECT" })}>
            <Plus aria-hidden="true" className="size-4" /> Add topic
          </button>
        }
      />

      <div className="space-y-1.5 [&_[data-studio-stats]_span]:normal-case [&_[data-studio-stats]_span]:tracking-normal" data-master-counts="">
        <StudioStatStrip label={`Counts for ${subject?.name || "this subject"}`} stats={stats} />
        <p className="text-[12.5px] text-fg-secondary">
          {plural(topicCount, "topic")} · {plural(subtopicCount, "subtopic")}. Counts cover active topics and subtopics; a lesson counts once it is published.
        </p>
      </div>

      {loadError && (
        <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-4 py-3 text-[13px] font-semibold text-danger-800">
          {loadError}
        </p>
      )}
      <div role="status" aria-live="polite">
        {message && (
          <p className={`rounded-card border px-4 py-3 text-[13px] font-semibold ${message.kind === "ok" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800"}`}>{message.text}</p>
        )}
      </div>

      {subjects.length === 0 ? (
        <StudioPanel>
          <StudioEmpty title="No subjects yet" body="Add the first subject; topics, subtopics and concepts go under it." />
          <button type="button" className={`${studioQuietAction} mt-3`} onClick={() => setCreating({ parentId: null, parentType: null })}>
            <Plus aria-hidden="true" className="size-4" /> Subject
          </button>
        </StudioPanel>
      ) : (
        <>
          <div role="group" aria-label="Subjects" className="flex flex-wrap items-center gap-2" data-subject-tabs="">
            {shownSubjects.map((s) => {
              const on = s.id === subjectId;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  disabled={reordering && !on}
                  onClick={() => {
                    setSubjectId(s.id);
                    setSelectedId(null);
                    setDraftOrder({});
                  }}
                  className={`focus-ring inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-[14px] font-semibold disabled:opacity-40 ${on ? "border-primary-700 bg-primary-700 text-white" : "border-line bg-surface text-fg hover:border-primary-200"}`}
                >
                  {s.name}
                  {!s.subjectType && <span className={`rounded-badge px-1.5 text-[11px] ${on ? "bg-white/20" : "bg-warning-50 text-warning-800"}`}>Type not set</span>}
                  {hiddenByDefault(s) && <span className="text-[11px]">{s.mergedInto ? "Merged" : "Inactive"}</span>}
                </button>
              );
            })}
            <button type="button" disabled={reordering} onClick={() => setCreating({ parentId: null, parentType: null })} className="focus-ring inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-[14px] font-semibold text-link hover:bg-primary-50 disabled:opacity-40">
              <Plus aria-hidden="true" className="size-4" /> Subject
            </button>
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
            <StudioPanel className="min-w-0">
              {reordering ? (
                <div className="mb-3 flex flex-wrap items-center gap-3 rounded-card border border-primary-200 bg-primary-50 px-3 py-2" data-reorder-bar="">
                  <p className="min-w-0 flex-1 text-[13px] text-fg">
                    <span className="font-semibold">Reorder {subject?.name}.</span> Use ↑ ↓ (Tab to a button, Enter to move). Nothing changes until you save.
                  </p>
                  <button type="button" onClick={cancelReorder} disabled={isPending} className={studioQuietAction}>
                    Cancel
                  </button>
                  <button type="button" onClick={saveOrder} disabled={isPending || changedParents.length === 0} className={studioQuietAction + " border border-primary-700 text-primary-800"}>
                    {isPending ? "Saving…" : "Save order"}
                  </button>
                </div>
              ) : (
                <div className="mb-3 grid gap-3">
                  {subject && (
                    <button type="button" onClick={() => setSelectedId(subject.id)} className={`${studioQuietAction} w-fit lg:hidden`}>
                      About {subject.name}
                    </button>
                  )}
                  <StudioField label="Find" htmlFor="tax-search">
                    <div className="relative">
                      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-500" />
                      <input id="tax-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, Hindi name or alias" className={`${studioControl} pl-9`} />
                    </div>
                  </StudioField>
                  <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5" data-tree-filters="">
                    {FILTERS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={filter === key}
                        onClick={() => setFilter(key)}
                        className={`focus-ring inline-flex min-h-9 items-center rounded-full border px-3 text-[13px] font-semibold ${filter === key ? "border-primary-700 bg-primary-50 text-primary-800" : "border-line text-fg-secondary hover:bg-ink-50"}`}
                      >
                        {key === "all" ? <>All</> : key === "nolesson" ? <>No lesson</> : key === "nohindi" ? <>No Hindi name</> : <>Inactive</>}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div aria-live="polite" className="sr-only">
                {announce}
              </div>
              {!subject || subject.children.length === 0 ? (
                <StudioEmpty title="No topics yet" body="Add the first topic of this subject." />
              ) : visible.size === 0 ? (
                <StudioEmpty title="Nothing to show" body={query.trim() ? "No name, Hindi name or alias matches this search here." : "No node matches this filter in this subject."} />
              ) : (
                <ul aria-label={`Master tree: ${subject.name}`} className="space-y-0.5" data-master-tree="">
                  {renderNodes(orderOf(subject), 0)}
                </ul>
              )}
            </StudioPanel>

            {panelNode && !reordering && (
              <NodePanel
                key={panelNode.id}
                node={panelNode}
                isSubjectView={!selected}
                byId={byId}
                all={all}
                aliases={aliasesByNode.get(panelNode.id) || []}
                lessonState={lessonStatus[panelNode.id] ?? null}
                usage={usage[panelNode.id] ?? null}
                usageError={usageError}
                retryUsage={() => setUsage((prev) => ({ ...prev }))}
                history={history[panelNode.id] ?? null}
                setHistory={(h) => setHistory((prev) => ({ ...prev, [panelNode.id]: h }))}
                initialMode={fixture?.panelMode ?? null}
                pending={isPending}
                onClose={() => setSelectedId(null)}
                onEdit={() => setEditing(panelNode.id)}
                onAddChild={() => setCreating({ parentId: panelNode.id, parentType: panelNode.nodeType })}
                onSelect={choose}
                run={run}
              />
            )}
          </div>
        </>
      )}

      {creating && <CreateDrawer key={`new-${creating.parentId}`} creating={creating} parent={creating.parentId ? byId.get(creating.parentId) || null : null} pending={isPending} onClose={() => setCreating(null)} run={run} />}
      {editing && byId.get(editing) && <EditNamesDrawer key={editing} node={byId.get(editing) as TaxonomyTreeNode} byId={byId} pending={isPending} onClose={() => setEditing(null)} run={run} />}
    </div>
  );
}

function rootSubjectType(node: TaxonomyTreeNode, byId: Map<string, TaxonomyTreeNode>): SubjectType | null {
  const root = node.rootSubjectId ? byId.get(node.rootSubjectId) : node.nodeType === "SUBJECT" ? node : undefined;
  return root?.subjectType ?? null;
}

/** "What this affects" — the facts every destructive confirm shows (never an estimate: a missing count says so). */
function Impact({ node, usage, usageError, aliasCount }: { node: TaxonomyTreeNode; usage: NodeUsage | null; usageError: string | null; aliasCount: number }) {
  const kids = descendantCounts(node);
  const childLine = [kids.topics && plural(kids.topics, "topic"), kids.subtopics && plural(kids.subtopics, "subtopic"), kids.concepts && plural(kids.concepts, "concept")].filter(Boolean).join(", ");
  if (!usage) return <p className="text-[13px] text-fg-secondary">{usageError ? `What this affects could not be loaded: ${usageError}` : "Loading what this affects…"}</p>;
  const published = usage.exams.filter((e) => e.status === "PUBLISHED").length;
  return (
    <ul className="grid gap-1 text-[13px] text-fg" data-impact="">
      {usage.questions !== null && <li data-impact-questions="">{plural(usage.questions, "question")} filed on this {LEVEL_NOUN[node.nodeType]}</li>}
      <li>{usage.exams.length === 0 ? "No exam syllabus uses it" : `${plural(usage.exams.length, "exam syllabus", "exam syllabi")} use it (${published} published, ${usage.exams.length - published} draft)`}</li>
      <li>{childLine ? `Below it: ${childLine}` : "Nothing below it"}</li>
      <li>{plural(aliasCount, "alias", "aliases")}</li>
    </ul>
  );
}

function NodePanel({
  node,
  isSubjectView,
  byId,
  all,
  aliases,
  lessonState,
  usage,
  usageError,
  retryUsage,
  history,
  setHistory,
  initialMode,
  pending,
  onClose,
  onEdit,
  onAddChild,
  onSelect,
  run,
}: {
  node: TaxonomyTreeNode;
  isSubjectView: boolean;
  byId: Map<string, TaxonomyTreeNode>;
  all: TaxonomyTreeNode[];
  aliases: TaxonomyAlias[];
  lessonState: "DRAFT" | "PUBLISHED" | null;
  usage: NodeUsage | null;
  usageError: string | null;
  retryUsage: () => void;
  history: NodeHistoryEntry[] | null;
  setHistory: (h: NodeHistoryEntry[]) => void;
  initialMode: PanelMode;
  pending: boolean;
  onClose: () => void;
  onEdit: () => void;
  onAddChild: () => void;
  onSelect: (id: string) => void;
  run: (fn: () => Promise<Result>, okText: string, after?: () => void) => void;
}) {
  const [mode, setMode] = useState<PanelMode>(initialMode);
  const [menuOpen, setMenuOpen] = useState(false);
  const [aliasEn, setAliasEn] = useState("");
  const [aliasHi, setAliasHi] = useState("");
  // ADMIN-BUTTONS-1: removing an alias asks first, in the page (this screen uses no browser dialogs)
  const [removeAliasId, setRemoveAliasId] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const [moveReason, setMoveReason] = useState("");
  const [mergeInto, setMergeInto] = useState("");
  const [mergeReason, setMergeReason] = useState("");
  const [mergeWord, setMergeWord] = useState("");
  const [internalConfirm, setInternalConfirm] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // phone: the panel opens full screen — move focus to its heading so the reader starts there
  useEffect(() => {
    if (!isSubjectView && typeof window !== "undefined" && !window.matchMedia("(min-width: 1024px)").matches) headingRef.current?.focus();
  }, [isSubjectView]);

  useEffect(() => {
    if (mode !== "history" || history) return;
    let live = true;
    loadTaxonomyNodeInfoAction(node.id, "history").then((r) => {
      if (!live) return;
      if (r.success && r.data.history) setHistory(r.data.history);
      else setHistoryError(r.success ? "Could not load the history." : r.error);
    });
    return () => {
      live = false;
    };
  }, [mode, history, node.id, setHistory]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  const parent = node.parentId ? byId.get(node.parentId) || null : null;
  const below = useMemo(() => descendantIds(node), [node]);
  const moveTargets = parent ? all.filter((n) => n.nodeType === parent.nodeType && n.isActive && n.id !== parent.id && !below.has(n.id)) : [];
  const mergeTargets = all.filter(
    (n) => n.nodeType === node.nodeType && n.isActive && n.id !== node.id && !below.has(n.id) && (node.nodeType === "SUBJECT" || n.rootSubjectId === node.rootSubjectId)
  );
  const moveTarget = moveTo ? byId.get(moveTo) : undefined;
  const mergeTarget = mergeInto ? byId.get(mergeInto) : undefined;
  const pathNames = namePath(node, byId);
  const kids = descendantCounts(node);
  const childTypes = allowedChildTypes(node.nodeType);
  const lessonText = lessonState === "PUBLISHED" ? "Published" : lessonState === "DRAFT" ? "Draft" : "No lesson";
  const lessonAllowed = node.nodeType !== "SUBJECT" && !node.isInternal && node.isActive;
  const normalizedEn = normalizeTaxonomyName(aliasEn);
  const normalizedHi = normalizeTaxonomyName(aliasHi);
  const open = (m: PanelMode) => {
    setMenuOpen(false);
    setInternalConfirm(false);
    setMode(m);
  };

  return (
    <aside
      aria-labelledby="node-panel-title"
      data-node-panel=""
      onKeyDown={(e) => {
        if (e.key === "Escape" && menuOpen) setMenuOpen(false);
      }}
      className={`${isSubjectView ? "hidden" : "fixed inset-0 z-40 overflow-y-auto bg-surface p-4"} lg:static lg:z-auto lg:block lg:overflow-visible lg:bg-transparent lg:p-0`}
    >
      <StudioPanel className="grid gap-5">
        <div className="grid gap-1.5">
          {!isSubjectView && (
            <button type="button" onClick={onClose} aria-label="Back to the tree" className="focus-ring -ml-2 inline-flex size-10 items-center justify-center rounded-control text-fg-secondary hover:bg-ink-100 lg:hidden">
              <ArrowLeft aria-hidden="true" className="size-5" />
            </button>
          )}
          <nav aria-label="Path" className="text-[12.5px] text-fg-secondary">
            {pathNames.join(" › ")}
          </nav>
          <h2 id="node-panel-title" ref={headingRef} tabIndex={-1} className="text-[20px] font-bold leading-tight text-fg outline-none">
            {node.name}
          </h2>
          {node.nameHi ? (
            <p className="text-[15px] text-fg-secondary">{node.nameHi}</p>
          ) : (
            <p className="inline-flex w-fit items-center rounded-badge border border-warning-200 bg-warning-50 px-2 py-0.5 text-[12.5px] font-semibold text-warning-800" data-no-hindi="">
              No Hindi name yet
            </p>
          )}
          {node.nodeType === "SUBJECT" &&
            (node.subjectType ? (
              <span className="w-fit rounded-badge border border-line bg-ink-50 px-2 py-0.5 text-[11px] font-semibold text-fg">{SUBJECT_TYPE_LABELS[node.subjectType]}</span>
            ) : (
              <span className="w-fit rounded-badge border border-warning-200 bg-warning-50 px-2 py-0.5 text-[11px] font-semibold text-warning-800">Type not set</span>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-2" data-panel-actions="">
          <button type="button" disabled={pending} onClick={onEdit} className={studioQuietAction}>
            Edit names
          </button>
          {childTypes.length > 0 && node.isActive && (
            <button type="button" disabled={pending} onClick={onAddChild} className={studioQuietAction}>
              <Plus aria-hidden="true" className="size-4" /> Add {LEVEL_NOUN[childTypes[0]]}
            </button>
          )}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              aria-label={`More actions for ${node.name}`}
              aria-expanded={menuOpen}
              aria-controls="node-more"
              onClick={() => setMenuOpen((v) => !v)}
              className="focus-ring inline-flex size-10 items-center justify-center rounded-control border border-line text-fg-secondary hover:bg-ink-100"
            >
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </button>
            {menuOpen && (
              <ul id="node-more" className="absolute right-0 z-30 mt-1 grid min-w-[13rem] gap-0.5 rounded-card border border-line bg-surface p-1 shadow-lg" data-more-menu="">
                {parent && (
                  <li>
                    <button type="button" onClick={() => open("move")} className="focus-ring w-full rounded-control px-3 py-2 text-left text-[14px] hover:bg-ink-50">
                      Move…
                    </button>
                  </li>
                )}
                {node.isActive && (
                  <li>
                    <button type="button" onClick={() => open("merge")} className="focus-ring w-full rounded-control px-3 py-2 text-left text-[14px] hover:bg-ink-50">
                      Merge into…
                    </button>
                  </li>
                )}
                <li>
                  {node.isActive ? (
                    <button type="button" onClick={() => open("inactive")} className="focus-ring w-full rounded-control px-3 py-2 text-left text-[14px] text-danger-700 hover:bg-danger-50">
                      Make inactive…
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => (setMenuOpen(false), run(() => setTaxonomyNodeActiveAction(node.id, true), `"${node.name}" is active again.`))}
                      className="focus-ring w-full rounded-control px-3 py-2 text-left text-[14px] hover:bg-ink-50"
                    >
                      Make active again
                    </button>
                  )}
                </li>
                {/* CA-7: internal = a legacy catch-all — question mapping only, never a lesson, course or public page */}
                {node.nodeType !== "SUBJECT" && (
                  <li>
                    <button type="button" onClick={() => (open(null), setInternalConfirm(true))} className="focus-ring w-full rounded-control px-3 py-2 text-left text-[14px] hover:bg-ink-50">
                      {node.isInternal ? "Make public again…" : "Mark internal…"}
                    </button>
                  </li>
                )}
                {/* SEO-TOPIC-CANON-1: the topic URL serves its subtopic's lesson; the subtopic URL redirects there */}
                {node.nodeType === "TOPIC" && (
                  <li>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => (setMenuOpen(false), run(() => setTaxonomyLessonAtTopicAction(node.id, !node.lessonAtTopic), node.lessonAtTopic ? `"${node.name}" lessons are back on their subtopic URLs.` : `"${node.name}" now serves its subtopic's lesson at the topic URL.`))}
                      className="focus-ring w-full rounded-control px-3 py-2 text-left text-[14px] hover:bg-ink-50"
                    >
                      {node.lessonAtTopic ? "Lesson back on subtopic URL" : "Serve lesson at topic URL"}
                    </button>
                  </li>
                )}
                <li>
                  <button type="button" onClick={() => open("history")} className="focus-ring w-full rounded-control px-3 py-2 text-left text-[14px] hover:bg-ink-50">
                    History
                  </button>
                </li>
              </ul>
            )}
          </div>
        </div>

        {internalConfirm && (
          <section aria-labelledby="sec-internal" className="grid gap-2 rounded-card border border-warning-200 bg-warning-50 p-3" data-confirm="internal">
            <h3 id="sec-internal" className="text-[14px] font-bold text-fg">
              {node.isInternal ? "Make this public again?" : "Mark this internal?"}
            </h3>
            <p className="text-[13px] text-fg">
              {node.isInternal ? "It can have lessons, courses and public pages again." : "Internal nodes keep their questions but never get a lesson, a course or a public page."}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => (setInternalConfirm(false), run(() => setTaxonomyNodeInternalAction(node.id, !node.isInternal), node.isInternal ? `"${node.name}" is no longer internal.` : `"${node.name}" is internal: no lessons, courses or public pages.`))}
                className={`${studioQuietAction} border border-primary-700`}
              >
                {node.isInternal ? "Confirm: not internal" : "Confirm: mark internal"}
              </button>
              <button type="button" onClick={() => setInternalConfirm(false)} className={studioQuietAction}>
                Cancel
              </button>
            </div>
          </section>
        )}

        {mode === "inactive" && (
          <section aria-labelledby="sec-inactive" className="grid gap-2 rounded-card border border-danger-200 bg-danger-50/40 p-3" data-confirm="inactive">
            <h3 id="sec-inactive" className="text-[14px] font-bold text-fg">
              Make “{node.name}” inactive?
            </h3>
            <p className="text-[13px] text-fg">It leaves the tree (find it again under the Inactive filter). Nothing is deleted; what points here stays. What it affects:</p>
            <Impact node={node} usage={usage} usageError={usageError} aliasCount={aliases.length} />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending || !usage}
                onClick={() => run(() => setTaxonomyNodeActiveAction(node.id, false), `"${node.name}" is inactive.`, () => setMode(null))}
                className="focus-ring inline-flex min-h-10 items-center rounded-control border border-danger-600 px-4 text-[14px] font-semibold text-danger-700 hover:bg-danger-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Make inactive
              </button>
              <button type="button" onClick={() => setMode(null)} className={studioQuietAction}>
                Cancel
              </button>
            </div>
          </section>
        )}

        {mode === "move" && parent && (
          <section aria-labelledby="sec-move" className="grid gap-3 rounded-card border border-warning-200 bg-warning-50/50 p-3" data-confirm="move">
            <h3 id="sec-move" className="text-[14px] font-bold text-fg">
              Move “{node.name}”
            </h3>
            <p className="text-[13px] text-fg-secondary">
              A {LEVEL_NOUN[node.nodeType]} moves only under another {LEVEL_NOUN[parent.nodeType]}. Its id and every link stay; its path changes, and everything below it moves with it.
            </p>
            <StudioField label="New parent" htmlFor="move-to">
              <select id="move-to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} className={studioControl}>
                <option value="">Choose…</option>
                {moveTargets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {namePath(t, byId).join(" › ")}
                  </option>
                ))}
              </select>
            </StudioField>
            <StudioField label="Reason (optional)" htmlFor="move-reason">
              <input id="move-reason" value={moveReason} onChange={(e) => setMoveReason(e.target.value)} className={studioControl} />
            </StudioField>
            {moveTarget && (
              <div className="grid gap-1 text-[13px]">
                <p>
                  New path: <span className="font-mono">{`${moveTarget.path}.${node.slug}`}</span>
                </p>
                <Impact node={node} usage={usage} usageError={usageError} aliasCount={aliases.length} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending || !moveTarget || !usage}
                onClick={() => moveTarget && run(() => moveTaxonomyNodeAction(node.id, moveTarget.id, moveReason), `"${node.name}" moved under "${moveTarget.name}".`, () => setMode(null))}
                className={`${studioQuietAction} border border-primary-700`}
              >
                {moveTarget ? `Confirm move under “${moveTarget.name}”` : "Confirm move"}
              </button>
              <button type="button" onClick={() => setMode(null)} className={studioQuietAction}>
                Cancel
              </button>
            </div>
          </section>
        )}

        {mode === "merge" && node.isActive && (
          <section aria-labelledby="sec-merge" className="grid gap-3 rounded-card border border-danger-200 p-3" data-confirm="merge">
            <h3 id="sec-merge" className="text-[14px] font-bold text-fg">
              Merge “{node.name}” into another {LEVEL_NOUN[node.nodeType]}
            </h3>
            <p className="text-[13px] text-fg-secondary">
              Owner action. Every question, lesson, mapping and record that points here moves to the target; this node&apos;s children move too; its names (both content languages) become aliases of the target; this node is deactivated. Nothing changes if anything conflicts
              (for example a published syllabus maps this node).
            </p>
            {mergeTargets.length === 0 ? (
              <p className="text-[13px] text-fg-secondary">No other active {LEVEL_NOUN[node.nodeType]} {node.nodeType === "SUBJECT" ? "exists" : "in this subject"}.</p>
            ) : (
              <>
                <StudioField label="Merge into" htmlFor="merge-into">
                  <select id="merge-into" value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} className={studioControl}>
                    <option value="">Choose…</option>
                    {mergeTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {namePath(t, byId).join(" › ")}
                      </option>
                    ))}
                  </select>
                </StudioField>
                <div className="grid gap-1 text-[13px]">
                  <p className="font-semibold text-fg">What moves{mergeTarget ? ` to “${mergeTarget.name}”` : ""}:</p>
                  <Impact node={node} usage={usage} usageError={usageError} aliasCount={aliases.length} />
                </div>
                <StudioField label={`Reason (at least ${MERGE_REASON_MIN} characters)`} htmlFor="merge-reason">
                  <input id="merge-reason" value={mergeReason} onChange={(e) => setMergeReason(e.target.value)} className={studioControl} />
                </StudioField>
                <StudioField label={`Type ${MERGE_CONFIRM_WORD} to confirm`} htmlFor="merge-word">
                  <input id="merge-word" value={mergeWord} onChange={(e) => setMergeWord(e.target.value)} autoComplete="off" className={`${studioControl} font-mono`} />
                </StudioField>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={pending || !mergeTarget || mergeReason.trim().length < MERGE_REASON_MIN || mergeWord !== MERGE_CONFIRM_WORD}
                    onClick={() =>
                      mergeTarget && run(() => mergeTaxonomyNodesAction(node.id, mergeTarget.id, mergeReason, mergeWord), `"${node.name}" merged into "${mergeTarget.name}".`, () => (setMode(null), onSelect(mergeTarget.id)))
                    }
                    className="focus-ring inline-flex min-h-10 items-center rounded-control border border-danger-600 px-4 text-[14px] font-semibold text-danger-700 hover:bg-danger-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Merge{mergeTarget ? ` into “${mergeTarget.name}”` : ""}
                  </button>
                  <button type="button" onClick={() => setMode(null)} className={studioQuietAction}>
                    Cancel
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        {mode === "history" && (
          <section aria-labelledby="sec-history" className="grid gap-2 rounded-card border border-line p-3" data-panel-history="">
            <div className="flex items-center justify-between gap-2">
              <h3 id="sec-history" className="text-[14px] font-bold text-fg">
                History
              </h3>
              <button type="button" onClick={() => setMode(null)} className={studioQuietAction}>
                Close
              </button>
            </div>
            <p className="text-[12.5px] text-fg-secondary">Newest first. Reorders show on the parent.</p>
            {history === null ? (
              <p className="text-[13px] text-fg-secondary">{historyError || "Loading…"}</p>
            ) : history.length === 0 ? (
              <p className="text-[13px] text-fg-secondary">No changes recorded yet.</p>
            ) : (
              <ol className="grid gap-1.5 text-[13px]">
                {history.map((h) => (
                  <li key={h.id} className="grid gap-0.5 border-b border-line pb-1.5 last:border-0">
                    <span className="font-semibold text-fg">{HISTORY_LABELS[h.action] || h.action}</span>
                    <span className="text-fg-secondary">
                      {new Date(h.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {h.actor}
                      {h.reason ? ` · ${h.reason}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        <section aria-labelledby="sec-counts" className="grid gap-2" data-panel-counts="">
          <h3 id="sec-counts" className="text-[14px] font-bold text-fg">
            Counts
          </h3>
          <dl className="grid grid-cols-2 gap-2 text-[13px]">
            {hasQuestionColumn(node.nodeType) ? (
              <div className={tileClass()} data-count="questions">
                <dt className={cn(tileLabelClass, "order-2")}>Questions</dt>
                <dd className={cn(tileNumberClass, "order-1")}>{usage && usage.questions !== null ? usage.questions.toLocaleString("en-IN") : "…"}</dd>
              </div>
            ) : (
              <div className={tileClass()} data-count="children">
                <dt className={cn(tileLabelClass, "order-2")}>Below it</dt>
                <dd className="order-1 text-body-sm font-semibold text-cl-charcoal">
                  {node.nodeType === "SUBJECT" ? `${plural(kids.topics, "topic")} · ${plural(kids.subtopics, "subtopic")}` : plural(kids.concepts, "concept")}
                </dd>
              </div>
            )}
            <div className={tileClass()} data-count="exams">
              <dt className={cn(tileLabelClass, "order-2")}>Exams</dt>
              <dd className={cn(tileNumberClass, "order-1")}>{usage ? usage.exams.length : "…"}</dd>
            </div>
          </dl>
          {usageError && !usage && (
            <p className="text-[13px] text-danger-700">
              {usageError}{" "}
              <button type="button" onClick={retryUsage} className="font-semibold underline">
                Try again
              </button>
            </p>
          )}
          {usage && usage.exams.length > 0 && (
            <ul className="grid gap-1 text-[13px]" aria-label="Exams that use it">
              {usage.exams.map((e, i) => (
                <li key={`${e.examTitle}-${e.versionNumber}-${e.via}-${i}`} className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-fg">{e.examTitle}</span>
                  {e.versionNumber !== null && <span className="text-fg-secondary">v{e.versionNumber}</span>}
                  <span className={`rounded-badge px-1.5 text-[11px] font-semibold ${e.status === "PUBLISHED" ? "bg-success-50 text-success-800" : "bg-ink-50 text-fg-secondary"}`}>{e.status === "PUBLISHED" ? "Published" : "Draft"}</span>
                  <span className="text-[12px] text-fg-secondary">{e.via === "NODE" ? "maps this node" : "via a parent"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {node.nodeType !== "SUBJECT" && (
          <section aria-labelledby="sec-lesson" className="grid gap-2" data-panel-lesson="">
            <h3 id="sec-lesson" className="text-[14px] font-bold text-fg">
              Lesson
            </h3>
            <p className="flex items-center gap-2 text-[13px] text-fg">
              <span aria-hidden="true" className={`inline-block size-2.5 rounded-full ${lessonState === "PUBLISHED" ? "bg-success-600" : lessonState === "DRAFT" ? "bg-warning-500" : "border border-ink-300 bg-white"}`} />
              {lessonText}
              {node.lessonAtTopic && <span className="text-fg-secondary">· served at the topic URL</span>}
            </p>
            {lessonAllowed ? (
              <Link href={`/admin/lessons/new?node=${node.id}`} className={`${studioQuietAction} w-fit`}>
                {lessonState ? "Open in lesson writer" : "Write lesson"}
              </Link>
            ) : (
              node.isInternal && <p className="text-[13px] text-fg-secondary">Internal: no lesson.</p>
            )}
          </section>
        )}

        <section aria-labelledby="sec-aliases" className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 id="sec-aliases" className="text-[14px] font-bold text-fg">
              Aliases
            </h3>
            {mode !== "aliases" && (
              <button type="button" onClick={() => open("aliases")} className={studioQuietAction}>
                <Plus aria-hidden="true" className="size-4" /> Add alias
              </button>
            )}
          </div>
          {aliases.length === 0 ? (
            <p className="text-[13px] text-fg-secondary">No aliases yet.</p>
          ) : (
            <ul className="flex flex-wrap gap-2" aria-label={`Aliases of ${node.name}`}>
              {aliases.map((a) => (
                <li key={a.id} className="inline-flex items-center gap-1 rounded-control border border-line bg-surface py-0.5 pl-2.5 pr-0.5 text-[13px]">
                  <span>{a.alias}</span>
                  <span className="text-[11px] text-ink-500">{a.language === "hi" ? "HI" : "EN"}</span>
                  {removeAliasId === a.id ? (
                    <span className="inline-flex items-center gap-1" data-alias-confirm="">
                      <span className="pl-1 text-[13px] font-semibold text-fg">Remove?</span>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => {
                          setRemoveAliasId(null);
                          run(() => removeTaxonomyAliasAction(a.id), `Alias "${a.alias}" removed.`);
                        }}
                        className="focus-ring inline-flex min-h-10 items-center rounded-control px-2 text-[13px] font-semibold text-danger-700 hover:bg-danger-50 adm-btn-danger adm-btn-sm"
                      >
                        Remove<span className="sr-only"> alias {a.alias}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRemoveAliasId(null)}
                        className="focus-ring inline-flex min-h-10 items-center rounded-control px-2 text-[13px] font-semibold text-fg-secondary hover:bg-ink-100 adm-btn-text adm-btn-sm"
                      >
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={pending}
                      aria-label={`Remove alias ${a.alias}`}
                      onClick={() => setRemoveAliasId(a.id)}
                      className="focus-ring inline-flex size-10 items-center justify-center rounded-control text-fg-secondary hover:bg-ink-100"
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {mode === "aliases" && (
            <div className="grid gap-2 rounded-card border border-line p-3" data-alias-form="">
              <p className="text-[12.5px] text-fg-secondary">Other names syllabi use for this node. An alias may not equal the name or alias of a sibling.</p>
              <div className="flex flex-wrap items-end gap-2">
                <StudioField label="English alias" htmlFor="alias-en" className="min-w-[12rem] flex-1">
                  <input id="alias-en" value={aliasEn} onChange={(e) => setAliasEn(e.target.value)} maxLength={160} className={studioControl} />
                </StudioField>
                <button
                  type="button"
                  disabled={pending || !normalizeTaxonomyName(aliasEn)}
                  onClick={() => run(() => addTaxonomyAliasAction(node.id, aliasEn, "en"), `Alias "${aliasEn.trim()}" added.`, () => setAliasEn(""))}
                  className={studioQuietAction}
                >
                  Add English alias
                </button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <StudioField label="Hindi alias" htmlFor="alias-hi" className="min-w-[12rem] flex-1">
                  <input id="alias-hi" lang="hi" data-content-field="alias_hi" value={aliasHi} onChange={(e) => setAliasHi(e.target.value)} maxLength={160} className={studioControl} />
                </StudioField>
                <button
                  type="button"
                  disabled={pending || !normalizeTaxonomyName(aliasHi)}
                  onClick={() => run(() => addTaxonomyAliasAction(node.id, aliasHi, "hi"), `Alias "${aliasHi.trim()}" added.`, () => setAliasHi(""))}
                  className={studioQuietAction}
                >
                  Add second-language alias
                </button>
              </div>
              {(normalizedEn || normalizedHi) && (
                <p className="text-[12px] text-fg-secondary">
                  Compared as: <span className="font-mono">{[normalizedEn, normalizedHi].filter(Boolean).join(" · ")}</span>
                </p>
              )}
              <button type="button" onClick={() => setMode(null)} className={`${studioQuietAction} w-fit`}>
                Done
              </button>
            </div>
          )}
        </section>

        <section aria-labelledby="sec-details" className="grid gap-2">
          <h3 id="sec-details" className="text-[14px] font-bold text-fg">
            Details
          </h3>
          <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
            <dt className="text-fg-secondary">Address</dt>
            <dd className="break-all font-mono text-[12px] text-fg">{node.path}</dd>
            <dt className="text-fg-secondary">Level</dt>
            <dd className="text-fg">{LEVEL_NAME[node.nodeType]}</dd>
            <dt className="text-fg-secondary">State</dt>
            <dd className="text-fg">
              {node.mergedInto ? `Merged into ${byId.get(node.mergedInto)?.name || "another node"}` : node.isActive ? "Active" : "Inactive"}
              {node.isInternal ? " · Internal" : ""}
            </dd>
            {node.stateCode && (
              <>
                <dt className="text-fg-secondary">State code</dt>
                <dd className="font-mono text-fg">{node.stateCode}</dd>
              </>
            )}
          </dl>
        </section>
      </StudioPanel>
    </aside>
  );
}

function CreateDrawer({
  creating,
  parent,
  pending,
  onClose,
  run,
}: {
  creating: { parentId: string | null; parentType: TaxonomyNodeType | null };
  parent: TaxonomyTreeNode | null;
  pending: boolean;
  onClose: () => void;
  run: (fn: () => Promise<Result>, okText: string, after?: () => void) => void;
}) {
  const childTypes = allowedChildTypes(creating.parentType);
  const [nodeType, setNodeType] = useState<TaxonomyNodeType>(childTypes[0] || "SUBJECT");
  const [name, setName] = useState("");
  const [nameHi, setNameHi] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [subjectType, setSubjectType] = useState<string>("");
  const [description, setDescription] = useState("");
  const effectiveSlug = slugTouched ? slug : slugifyTaxonomyName(name);

  const submit = () =>
    run(
      () =>
        createTaxonomyNodeAction({
          parentId: creating.parentId,
          nodeType,
          name,
          slug: effectiveSlug,
          description,
          nameHi: nameHi || null,
          subjectType: nodeType === "SUBJECT" ? subjectType || null : null,
        }),
      `${LEVEL_NAME[nodeType]} "${name.trim()}" created.`,
      onClose
    );

  return (
    <StudioDrawer
      open
      onClose={onClose}
      title={parent ? `Add ${LEVEL_NOUN[childTypes[0] || "TOPIC"]} under ${parent.name}` : "Add subject"}
      subtitle={parent ? parent.path : "A new subject of the master tree"}
      footer={
        <>
          <button type="button" onClick={onClose} className={studioQuietAction}>
            Cancel
          </button>
          <button type="button" disabled={pending || !name.trim()} onClick={submit} className={studioPrimaryAction}>
            {pending ? "Saving…" : "Create"}
          </button>
        </>
      }
    >
      <div className="grid gap-4">
        {childTypes.length > 1 && (
          <StudioField label="Level" htmlFor="new-type">
            <select id="new-type" value={nodeType} onChange={(e) => setNodeType(e.target.value as TaxonomyNodeType)} className={studioControl}>
              {childTypes.map((t) => (
                <option key={t} value={t}>
                  {LEVEL_NAME[t]}
                </option>
              ))}
            </select>
          </StudioField>
        )}
        <StudioField label="Name (English)" htmlFor="new-name">
          <input id="new-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required className={studioControl} />
        </StudioField>
        <StudioField label="Hindi name (optional)" htmlFor="new-name-hi">
          <input id="new-name-hi" lang="hi" data-content-field="name_hi" value={nameHi} onChange={(e) => setNameHi(e.target.value)} maxLength={160} className={studioControl} />
        </StudioField>
        <StudioField label="Slug" htmlFor="new-slug">
          <input
            id="new-slug"
            value={effectiveSlug}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value);
            }}
            className={`${studioControl} font-mono`}
          />
        </StudioField>
        {nodeType === "SUBJECT" && (
          <StudioField label="Subject type" htmlFor="new-subject-type">
            <select id="new-subject-type" value={subjectType} onChange={(e) => setSubjectType(e.target.value)} className={studioControl}>
              <option value="">Not set</option>
              {SUBJECT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {SUBJECT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </StudioField>
        )}
        <StudioField label="Description (optional)" htmlFor="new-description">
          <input id="new-description" value={description} onChange={(e) => setDescription(e.target.value)} className={studioControl} />
        </StudioField>
        <p className="text-[13px] text-fg-secondary">
          The slug must be unique under this parent; the address is {parent ? `${parent.path}.` : ""}
          <span className="font-mono">{effectiveSlug || "…"}</span>.{PROJECTED_NODE_TYPES.includes(nodeType) ? " This node also appears in the app's subject and topic lists with the same id." : ""}
        </p>
      </div>
    </StudioDrawer>
  );
}

function EditNamesDrawer({
  node,
  byId,
  pending,
  onClose,
  run,
}: {
  node: TaxonomyTreeNode;
  byId: Map<string, TaxonomyTreeNode>;
  pending: boolean;
  onClose: () => void;
  run: (fn: () => Promise<Result>, okText: string, after?: () => void) => void;
}) {
  const [name, setName] = useState(node.name);
  const [slug, setSlug] = useState(node.slug);
  const [nameHi, setNameHi] = useState(node.nameHi || "");
  const [subjectType, setSubjectType] = useState<string>(node.subjectType || "");
  const [stateCode, setStateCode] = useState(node.stateCode || "");
  const stateAllowed = (node.nodeType === "SUBJECT" ? subjectType : rootSubjectType(node, byId)) === "STATE_SPECIFIC";
  const namesChanged = name.trim() !== node.name || slug.trim() !== node.slug;
  const detailsChanged = (nameHi.trim() || null) !== node.nameHi || (subjectType || null) !== node.subjectType || (stateCode.trim().toUpperCase() || null) !== node.stateCode;

  const save = () =>
    run(
      async () => {
        if (namesChanged) {
          const r = await renameTaxonomyNodeAction(node.id, name, slug);
          if (!r.success) return r;
        }
        if (detailsChanged) {
          return updateTaxonomyDetailsAction(node.id, { nameHi: nameHi.trim() || null, subjectType: subjectType || null, stateCode: stateCode.trim().toUpperCase() || null });
        }
        return { success: true };
      },
      `"${name.trim()}" saved.`,
      onClose
    );

  return (
    <StudioDrawer
      open
      onClose={onClose}
      title={`Edit names: ${node.name}`}
      subtitle={<span className="font-mono text-[12px]">{node.path}</span>}
      footer={
        <>
          <button type="button" onClick={onClose} className={studioQuietAction}>
            Cancel
          </button>
          <button type="button" disabled={pending || (!namesChanged && !detailsChanged) || !name.trim()} onClick={save} className={studioPrimaryAction}>
            {pending ? "Saving…" : "Save names"}
          </button>
        </>
      }
    >
      <div className="grid gap-4">
        <StudioField label="Name (English)" htmlFor="node-name">
          <input id="node-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={studioControl} />
        </StudioField>
        <StudioField label="Hindi name" htmlFor="node-name-hi">
          <input id="node-name-hi" lang="hi" data-content-field="name_hi" value={nameHi} onChange={(e) => setNameHi(e.target.value)} maxLength={160} className={studioControl} />
        </StudioField>
        <StudioField label="Slug (unique under the parent; changes the address)" htmlFor="node-slug">
          <input id="node-slug" value={slug} onChange={(e) => setSlug(e.target.value)} className={`${studioControl} font-mono`} />
        </StudioField>
        {node.nodeType === "SUBJECT" && (
          <StudioField label="Subject type" htmlFor="node-subject-type">
            <select id="node-subject-type" value={subjectType} onChange={(e) => setSubjectType(e.target.value)} className={studioControl}>
              <option value="">Not set</option>
              {SUBJECT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {SUBJECT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </StudioField>
        )}
        {stateAllowed && (
          <StudioField label="State code (two letters)" htmlFor="node-state">
            <input id="node-state" value={stateCode} onChange={(e) => setStateCode(e.target.value.toUpperCase())} maxLength={2} className={`${studioControl}`} />
          </StudioField>
        )}
      </div>
    </StudioDrawer>
  );
}
