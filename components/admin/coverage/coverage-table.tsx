"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Check, Search } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { PillTabs } from "@/components/admin/pill-tabs";
import { card, field } from "@/components/admin/exam-onboarding/exams-ui";
import { PAGE_ROWS, filterCounts, filterRows, priorityLabel, type CoverageFilter, type SectionTab } from "@/lib/learning/coverage-view";

/**
 * ADMIN-UX-4: the ONE coverage table — a pill tab per syllabus section ("published / total", DESIGN_SYSTEM §17), then
 * Missing (default) · Published · All + search, high yield first, 15 rows and "Show N more". English: ✓ Published or
 * "Build lesson" (the existing lesson-create link). "Missing" is never red: red is for errors only.
 */
const FILTERS: Array<{ key: CoverageFilter; label: string }> = [
  { key: "missing", label: "Missing" },
  { key: "published", label: "Published" },
  { key: "all", label: "All" },
];

const PRIORITY_TONE: Record<string, string> = {
  HIGH_YIELD: "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text",
  CORE: "border-cl-cloud bg-cl-cloud text-cl-charcoal",
  MODERATE: "border-cl-cloud bg-cl-cloud text-cl-charcoal",
  LOW: "border-cl-line bg-transparent text-cl-slate",
  OPTIONAL: "border-cl-line bg-transparent text-cl-slate",
};

export function CoverageTable({ tabs, sectionsFailed }: { tabs: SectionTab[]; sectionsFailed: boolean }) {
  const [tabKey, setTabKey] = useState<string | null>(tabs[0]?.key ?? null);
  const [filter, setFilter] = useState<CoverageFilter>("missing");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_ROWS);
  const tab = tabs.find((t) => t.key === tabKey) ?? tabs[0] ?? null;
  const counts = useMemo(() => filterCounts(tab?.rows ?? []), [tab]);
  const rows = useMemo(() => (tab ? filterRows(tab.rows, filter, query) : []), [tab, filter, query]);
  const shown = rows.slice(0, limit);
  const more = rows.length - shown.length;
  const reset = () => setLimit(PAGE_ROWS);

  if (!tab) {
    return (
      <div className={cn(card, "p-6 text-body-sm text-cl-slate")} data-coverage-no-topics="">
        No mapped topics yet. Map the syllabus to the master tree to see coverage here.
      </div>
    );
  }

  const emptyText =
    query.trim() !== ""
      ? `No topics in ${tab.title} match “${query.trim()}”.`
      : filter === "missing"
        ? `Every topic in ${tab.title} has a published English lesson.`
        : filter === "published"
          ? `No topic in ${tab.title} has a published English lesson yet.`
          : `No topics in ${tab.title}.`;

  return (
    <section aria-label="Topics by syllabus section" className="min-w-0" data-coverage-sections="">
      {sectionsFailed && (
        <p role="status" className="mb-2 text-caption text-cl-slate" data-sections-failed="">
          The syllabus sections could not be read, so every topic is listed in one table.
        </p>
      )}
      {/* owner, 13 Dec 2026: every target on this page is 48 px (Design System v2) — the shared pills (≥ 44 px, §17) are raised
          to 48 here only, by a wrapper rule; the shared component is unchanged */}
      <div className="min-w-0 rounded-t-card border border-b-0 border-cl-line bg-cl-white p-1 dark:bg-cl-charcoal [&_[data-pill-tab]]:min-h-12" data-coverage-tabs="">
        <PillTabs
          label="Syllabus sections"
          idPrefix="coverage-section"
          controls="coverage-section-panel"
          tabs={tabs.map((t) => ({ key: t.key, label: t.title, count: `${t.published}/${t.total}` }))}
          selected={tab.key}
          onSelect={(k) => {
            setTabKey(k);
            reset();
          }}
        />
      </div>
      <div id="coverage-section-panel" role="tabpanel" aria-labelledby={`coverage-section-${tab.key}`} className={cn(card, "min-w-0 rounded-t-none")}>
        <div className="flex flex-wrap items-center gap-2 border-b border-cl-line p-3" data-coverage-filters="">
          <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => {
              const on = filter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setFilter(f.key);
                    reset();
                  }}
                  className={cn(
                    "focus-ring inline-flex min-h-12 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-body-sm font-semibold transition-colors duration-120 ease-standard",
                    on ? "border-cl-charcoal bg-cl-charcoal text-cl-white" : "border-cl-line bg-cl-white text-cl-slate hover:bg-cl-cloud",
                  )}
                  data-filter={f.key}
                >
                  {f.label} <span className="tabular-nums">· {counts[f.key]}</span>
                </button>
              );
            })}
          </div>
          <label className="relative ml-auto w-full min-w-0 sm:w-64">
            <span className="sr-only">Search topics in {tab.title}</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                reset();
              }}
              placeholder="Search topics…"
              className={cn(field, "w-full pl-9")}
              data-coverage-search=""
            />
          </label>
        </div>

        {rows.length === 0 ? (
          <p className="p-6 text-body-sm text-cl-slate" data-coverage-empty-filter="">
            {emptyText}
          </p>
        ) : (
          <div className="relative overflow-x-auto" data-coverage-scroller="">
            <table className="w-full border-collapse text-body-sm sm:min-w-[34rem]" data-coverage-table="">
              <caption className="sr-only">
                {tab.title}: {FILTERS.find((f) => f.key === filter)?.label} topics, high yield first — {rows.length} in all, {shown.length} shown
              </caption>
              <thead>
                <tr className="border-b border-cl-line text-left">
                  {["Topic", "Priority", "English", "Hindi"].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn("whitespace-nowrap px-3 py-3 text-caption font-medium uppercase tracking-wide text-cl-slate sm:px-4", h === "Priority" && "hidden sm:table-cell")}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.nodeId} className="border-b border-cl-line last:border-b-0" data-coverage-row={r.en ? "published" : "missing"}>
                    <td className="px-3 py-2 align-middle font-medium text-cl-charcoal sm:px-4">
                      {r.name}
                      {/* phone: the priority sits under the name, so Topic · English · Hindi fit in 390 px */}
                      <div className="mt-1 sm:hidden">
                        <Priority tier={r.weightageTier} />
                      </div>
                    </td>
                    <td className="hidden px-4 py-2 align-middle sm:table-cell">
                      <Priority tier={r.weightageTier} />
                    </td>
                    <td className="px-3 py-2 align-middle sm:px-4">
                      {r.en ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-success-800" data-en="published">
                          <Check aria-hidden="true" className="size-4" /> Published
                        </span>
                      ) : (
                        <Link
                          href={`/admin/lessons/new?node=${r.nodeId}`}
                          className="focus-ring inline-flex min-h-12 items-center whitespace-nowrap rounded-control border border-cl-blue-line px-3 font-semibold text-cl-blue-text transition-colors duration-120 ease-standard hover:bg-cl-blue-tint"
                          data-en="build"
                        >
                          Build lesson<span className="sr-only">: {r.name}</span>
                        </Link>
                      )}
                    </td>
                    <td className="px-3 py-2 align-middle sm:px-4">
                      {r.hi ? (
                        <span className="inline-flex items-center text-success-800" data-hi="published">
                          <Check aria-hidden="true" className="size-4" />
                          <span className="sr-only">Published</span>
                        </span>
                      ) : (
                        <span className="text-cl-slate" data-hi="none">
                          —<span className="sr-only">Not yet</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {more > 0 && (
          <div className="border-t border-cl-line p-2">
            <button
              type="button"
              onClick={() => setLimit((n) => n + more)}
              className="focus-ring inline-flex min-h-12 items-center rounded-control px-3 text-body-sm font-semibold text-cl-blue-text hover:bg-cl-blue-tint"
              data-show-more=""
            >
              Show {more} more
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function Priority({ tier }: { tier: string | null }) {
  if (tier && PRIORITY_TONE[tier]) {
    return (
      <span data-priority={tier} className={cn("inline-flex whitespace-nowrap rounded-badge border px-2 py-0.5 text-caption font-semibold", PRIORITY_TONE[tier])}>
        {priorityLabel(tier)}
      </span>
    );
  }
  return (
    <span className="text-cl-slate" data-priority="none">
      —<span className="sr-only">No priority set</span>
    </span>
  );
}
