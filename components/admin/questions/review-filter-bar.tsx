"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { PillTabs } from "@/components/admin/pill-tabs";
import { BumpCount, Kbd } from "@/components/admin/questions/review-polish";

/** the stage tabs as soft pills (DESIGN_SYSTEM §17) with their counts; a count that changes gives a small bump */
export function ReviewStageTabs<K extends string>({ stages, counts, selected, onSelect }: { stages: Array<{ key: K; label: string }>; counts: Record<K, number>; selected: K; onSelect: (k: K) => void }) {
  return (
    <PillTabs
      label="Show"
      idPrefix="rq-stage"
      controls="rq-list"
      tabs={stages.map((s) => ({ key: s.key, label: s.label, count: <BumpCount value={counts[s.key]} /> }))}
      selected={selected}
      onSelect={(k) => onSelect(k as K)}
      data-review-chips=""
    />
  );
}

/**
 * ADMIN-POLISH item 2 — the one compact bar of Questions › Review: search, a searchable Topic picker grouped by subject,
 * how it was added (Any / Typed / AI / Imported / Sets only), and a "Shortcuts" toggle with the A / R / J / K keys.
 * Filters only: it never changes a question.
 */

export type SourceFilter = "ALL" | "MANUAL" | "AI_EXTERNAL" | "CSV_IMPORT" | "SETS";
export const SOURCE_CHIPS: Array<{ key: SourceFilter; label: string }> = [
  { key: "ALL", label: "Any" },
  { key: "MANUAL", label: "Typed" },
  { key: "AI_EXTERNAL", label: "AI" },
  { key: "CSV_IMPORT", label: "Imported" },
  { key: "SETS", label: "Sets only" },
];
/** does a row pass the "how it was added" chip */
export const matchesSource = (f: SourceFilter, origin: string, isSet: boolean) => (f === "ALL" ? true : f === "SETS" ? isSet : origin === f);

export type TopicGroup = { subject: string; topics: Array<{ id: string; name: string }> };

/** the topics of the list, grouped by subject (a topic the taxonomy does not know goes under "Other") */
export function groupTopics(topics: Array<[string, string]>, subjectOf: Record<string, string>): TopicGroup[] {
  const m = new Map<string, TopicGroup>();
  for (const [id, name] of topics) {
    const subject = subjectOf[id] || "Other";
    if (!m.has(subject)) m.set(subject, { subject, topics: [] });
    m.get(subject)!.topics.push({ id, name });
  }
  return [...m.values()].sort((a, b) => (a.subject === "Other" ? 1 : b.subject === "Other" ? -1 : a.subject.localeCompare(b.subject)));
}

const fieldBox = "flex min-h-11 items-center gap-2 rounded-control border border-line bg-surface px-3";

function TopicPicker({ groups, value, onChange }: { groups: TopicGroup[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const name = value === "ALL" ? "All topics" : groups.flatMap((g) => g.topics).find((t) => t.id === value)?.name ?? "All topics";
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return groups.map((g) => ({ ...g, topics: g.topics.filter((t) => !s || t.name.toLowerCase().includes(s) || g.subject.toLowerCase().includes(s)) })).filter((g) => g.topics.length);
  }, [groups, q]);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setQ("");
  };

  return (
    <div
      ref={box}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)} className={`${fieldBox} focus-ring whitespace-nowrap text-body-sm text-fg hover:bg-cl-cloud`} data-topic-picker="">
        Topic: <span className="max-w-48 truncate font-semibold">{name}</span>
        <ChevronDown aria-hidden="true" className="size-4 text-fg-secondary" />
      </button>
      {open && (
        <div id={listId} className="cl-fade-in absolute left-0 top-12 z-40 w-72 rounded-card border border-line bg-surface p-2 shadow-e2" data-topic-pop="">
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Type a topic"
            aria-label="Find a topic"
            className="focus-ring mb-1 min-h-10 w-full rounded-control border border-line bg-surface px-3 text-body"
          />
          <div className="max-h-72 overflow-y-auto">
            <button type="button" onClick={() => pick("ALL")} aria-pressed={value === "ALL"} className="focus-ring block min-h-10 w-full rounded-control px-3 text-left text-body-sm hover:bg-cl-cloud aria-pressed:font-semibold aria-pressed:text-cl-blue-text">
              All topics
            </button>
            {shown.map((g) => (
              <div key={g.subject} role="group" aria-label={g.subject}>
                <p className="mx-3 mb-0.5 mt-2 text-caption font-semibold text-fg-secondary">{g.subject}</p>
                {g.topics.map((t) => (
                  <button key={t.id} type="button" onClick={() => pick(t.id)} aria-pressed={value === t.id} className="focus-ring block min-h-10 w-full rounded-control px-3 text-left text-body-sm hover:bg-cl-cloud aria-pressed:font-semibold aria-pressed:text-cl-blue-text">
                    {t.name}
                  </button>
                ))}
              </div>
            ))}
            {shown.length === 0 && <p className="px-3 py-2 text-body-sm text-fg-secondary">No topic matches.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Any / Typed / AI / Imported / Sets only — toggle buttons; the first one's id is `${idPrefix}-ALL` (the field's label points at it) */
export function SourceChips({ value, onChange, idPrefix }: { value: SourceFilter; onChange: (f: SourceFilter) => void; idPrefix: string }) {
  return (
    <div role="group" aria-label="How it was added" className="flex flex-wrap gap-1.5" data-review-source="">
      {SOURCE_CHIPS.map((c) => (
        <button
          key={c.key}
          id={`${idPrefix}-${c.key}`}
          type="button"
          aria-pressed={value === c.key}
          onClick={() => onChange(c.key)}
          className="focus-ring min-h-10 rounded-full border border-line bg-surface px-3 text-body-sm text-fg hover:bg-cl-cloud aria-pressed:border-transparent aria-pressed:bg-cl-blue-tint aria-pressed:font-semibold aria-pressed:text-cl-blue-text"
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

export function ReviewFilterBar({
  search,
  onSearch,
  topicGroups,
  topic,
  onTopic,
  sourceSlot,
  isAdmin,
}: {
  search: string;
  onSearch: (v: string) => void;
  topicGroups: TopicGroup[];
  topic: string;
  onTopic: (id: string) => void;
  /** the "How it was added" chips, labelled by the page (SourceChips inside its field) */
  sourceSlot: React.ReactNode;
  isAdmin: boolean;
}) {
  const [keysOpen, setKeysOpen] = useState(false);
  const keysId = useId();
  return (
    <div className="space-y-2" data-review-filter-bar="">
      <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-3">
        <label className={`${fieldBox} min-w-56 flex-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus`}>
          <Search aria-hidden="true" className="size-4 shrink-0 text-fg-secondary" />
          <span className="sr-only">Search question text</span>
          <input type="search" value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search question text" className="min-w-0 flex-1 bg-transparent text-body outline-none" data-review-search="" />
        </label>
        <TopicPicker groups={topicGroups} value={topic} onChange={onTopic} />
        {sourceSlot}
        <button type="button" aria-expanded={keysOpen} aria-controls={keysId} onClick={() => setKeysOpen((o) => !o)} className={`${fieldBox} focus-ring text-body-sm font-medium text-fg hover:bg-cl-cloud`} data-review-shortcuts="">
          Shortcuts
        </button>
      </div>
      <div id={keysId} hidden={!keysOpen} className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-body-sm text-fg-secondary" data-review-keys="">
        <span>
          <Kbd>A</Kbd> {isAdmin ? "approve (confirms all six checks)" : "approve (after your six checks)"}
        </span>
        <span>
          <Kbd>R</Kbd> reject
        </span>
        <span>
          <Kbd>J</Kbd> next
        </span>
        <span>
          <Kbd>K</Kbd> previous
        </span>
        <span>Keys work while the review panel is open and you are not typing.</span>
      </div>
    </div>
  );
}
