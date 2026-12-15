"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { PillTabs } from "@/components/admin/pill-tabs";
import { card, field } from "@/components/admin/exam-onboarding/exams-ui";
import { formatIst } from "@/lib/learning/coverage-view";
import type { LessonListData } from "@/lib/lessons/admin-types";
import {
  ALL_SUBJECTS,
  LESSON_FILTERS,
  LESSON_PAGE_ROWS,
  englishTags,
  filterCounts,
  filterLessons,
  hindiTag,
  inSubject,
  listStats,
  subjectTabs,
  usedByLabel,
  visibleRows,
  type LessonFilter,
  type Tag,
  type TagTone,
} from "@/lib/lessons/lesson-list-view";
import { TileNumber, tileClass, tileLabelClass, tileNumberClass } from "@/components/admin/studio/studio-page";

/** the two language column labels (table headers; on a phone, the labels of the tags under the name) */
const LANG_COL = { en: "English", hi: "Hindi" } as const;

/**
 * ADMIN-UX-9 (approved design, decision 145): the Lessons list — subject pill tabs (master tree, with counts), four counts
 * (Published · Drafts · Need Hindi · Topics without a lesson → Coverage), chips + search, and one table: Lesson (+ topic
 * path) · English · Hindi · Used by · Updated (IST) · Open. Test lessons only with "Show test lessons". Reads nothing
 * itself: the rows come from LessonOverviewService.list() (one batched read).
 */
const TAG_TONE: Record<TagTone, string> = {
  published: "border-success-200 bg-success-50 text-success-800",
  draft: "border-ink-300 bg-ink-100 text-ink-700",
  outdated: "border-warning-200 bg-warning-50 text-warning-800",
  none: "border-cl-line bg-transparent text-cl-slate",
  archived: "border-cl-line bg-transparent text-cl-slate",
};

function SquareTag({ tag }: { tag: Tag }) {
  return (
    <span className={cn("inline-flex whitespace-nowrap rounded-[4px] border px-1.5 py-0.5 text-caption font-semibold", TAG_TONE[tag.tone])} data-tag={tag.tone}>
      {tag.label}
    </span>
  );
}

export function LessonList({ data }: { data: LessonListData }) {
  const [subject, setSubject] = useState<string>(ALL_SUBJECTS);
  const [filter, setFilter] = useState<LessonFilter>("all");
  const [query, setQuery] = useState("");
  const [showTest, setShowTest] = useState(false);
  const [limit, setLimit] = useState(LESSON_PAGE_ROWS);

  const testCount = data.rows.filter((r) => r.isTest).length;
  const visible = useMemo(() => visibleRows(data.rows, showTest), [data.rows, showTest]);
  const tabs = useMemo(() => subjectTabs(visible, data.subjects), [visible, data.subjects]);
  const current = tabs.some((t) => t.key === subject) ? subject : ALL_SUBJECTS;
  const scoped = useMemo(() => inSubject(visible, current), [visible, current]);
  const stats = listStats(scoped, data.missing, current);
  const counts = useMemo(() => filterCounts(scoped), [scoped]);
  const rows = useMemo(() => filterLessons(scoped, filter, query), [scoped, filter, query]);
  const shown = rows.slice(0, limit);
  const more = rows.length - shown.length;
  const reset = () => setLimit(LESSON_PAGE_ROWS);
  const subjectName = tabs.find((t) => t.key === current)?.label ?? "All";

  const STATS: Array<{ key: string; label: string; value: number | null; href?: string }> = [
    { key: "published", label: "Published", value: stats.published },
    { key: "drafts", label: "Drafts", value: stats.drafts },
    { key: "need-hindi", label: "Need Hindi", value: stats.needHindi },
    { key: "missing", label: "Topics without a lesson", value: stats.missingTopics, href: "/admin/coverage" },
  ];

  return (
    <section aria-label="Lessons" className="flex min-w-0 flex-col gap-4" data-lesson-list="">
      {!data.examsRead && (
        <p role="status" className="text-caption text-cl-slate" data-exams-unread="">
          The exam courses could not be read, so “Used by” and “Topics without a lesson” are not shown. Reload the page.
        </p>
      )}

      <div className="min-w-0 rounded-card border border-cl-line bg-cl-white p-1 dark:bg-cl-charcoal" data-lesson-subjects="">
        <PillTabs
          label="Subjects"
          idPrefix="lesson-subject"
          controls="lesson-subject-panel"
          tabs={tabs.map((t) => ({ key: t.key, label: t.label, count: t.count }))}
          selected={current}
          onSelect={(k) => {
            setSubject(k);
            reset();
          }}
        />
      </div>

      <div id="lesson-subject-panel" role="tabpanel" aria-labelledby={`lesson-subject-${current}`} className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-lesson-stats="">
          {STATS.map((s) => {
            // ADMIN-CONSISTENCY-1: the shared Syllabus tile — number on top, sentence-case label below
            const inner = (
              <>
                <span className={tileNumberClass}>
                  <TileNumber value={s.value} />
                </span>
                <span className={tileLabelClass}>{s.label}</span>
              </>
            );
            const cls = tileClass();
            return s.href ? (
              <Link key={s.key} href={s.href} className={cn(cls, "focus-ring hover:border-cl-blue-line")} data-stat={s.key}>
                {inner}
                <span className="text-caption font-semibold text-cl-blue-text">Coverage →</span>
              </Link>
            ) : (
              <div key={s.key} className={cls} data-stat={s.key}>
                {inner}
              </div>
            );
          })}
        </div>

        <div className={cn(card, "min-w-0")}>
          <div className="flex flex-wrap items-center gap-2 border-b border-cl-line p-3" data-lesson-filters="">
            <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
              {LESSON_FILTERS.map((f) => {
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
              <span className="sr-only">Search lessons</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  reset();
                }}
                placeholder="Search lessons…"
                className={cn(field, "w-full pl-9")}
                data-lesson-search=""
              />
            </label>
            <label className="inline-flex min-h-12 w-full items-center gap-2 text-body-sm font-medium text-cl-slate sm:w-auto" data-show-test="">
              <input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} className="focus-ring size-5 accent-primary-700" />
              Show test lessons <span className="tabular-nums">({testCount})</span>
            </label>
          </div>

          {data.rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center" data-lesson-empty="">
              <p className="text-[15px] font-semibold text-fg">No lessons yet</p>
              <p className="max-w-md text-[13px] text-fg-secondary">A lesson belongs to one master-tree topic. Start one with New lesson.</p>
            </div>
          ) : rows.length === 0 ? (
            <p className="p-6 text-body-sm text-cl-slate" data-lesson-empty-filter="">
              {query.trim() ? `No lessons in ${subjectName} match “${query.trim()}”.` : `No ${LESSON_FILTERS.find((f) => f.key === filter)?.label.toLowerCase()} lessons in ${subjectName}.`}
            </p>
          ) : (
            <div className="relative overflow-x-auto" data-lesson-scroller="">
              <table className="w-full border-collapse text-body-sm" data-lesson-table="">
                <caption className="sr-only">
                  Lessons in {subjectName}: {LESSON_FILTERS.find((f) => f.key === filter)?.label} — {rows.length} in all, {shown.length} shown
                </caption>
                <thead>
                  <tr className="border-b border-cl-line text-left">
                    {[
                      ["Lesson", ""],
                      [LANG_COL.en, "hidden sm:table-cell"],
                      [LANG_COL.hi, "hidden sm:table-cell"],
                      ["Used by", "hidden lg:table-cell"],
                      ["Updated", "hidden md:table-cell"],
                    ].map(([h, cls]) => (
                      <th key={h} scope="col" className={cn("whitespace-nowrap px-3 py-3 text-caption font-medium text-cl-slate sm:px-4", cls)}>
                        {h}
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-3 sm:px-4">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const updated = formatIst(r.updatedAt);
                    return (
                      <tr key={r.id} className="border-b border-cl-line last:border-b-0" data-lesson-row={r.status.toLowerCase()} data-test-lesson={r.isTest ? "" : undefined}>
                        <td className="px-3 py-2 align-middle sm:min-w-[12rem] sm:px-4">
                          <span className="font-semibold text-cl-charcoal" data-lesson-title="">
                            {r.title}
                          </span>
                          {r.topicPath && (
                            <span className="mt-0.5 block text-caption text-cl-slate" data-lesson-path="">
                              {r.topicPath}
                            </span>
                          )}
                          {/* phone: the two language tags sit under the name (the columns would push Open off screen) */}
                          <span className="mt-1 flex flex-wrap items-center gap-1 sm:hidden" data-phone-tags="">
                            <span className="text-caption text-cl-slate">{LANG_COL.en}</span>
                            {englishTags(r).map((t) => (
                              <SquareTag key={t.label} tag={t} />
                            ))}
                            <span className="ml-2 text-caption text-cl-slate">{LANG_COL.hi}</span>
                            <SquareTag tag={hindiTag(r)} />
                          </span>
                          {/* phone / tablet: Used by and Updated sit under the name */}
                          <span className="mt-0.5 block text-caption text-cl-slate lg:hidden">
                            {data.examsRead ? usedByLabel(r.usedBy) : null}
                            <span className="md:hidden">{updated ? `${data.examsRead ? " · " : ""}${updated}` : null}</span>
                          </span>
                        </td>
                        <td className="hidden px-3 py-2 align-middle sm:table-cell sm:px-4">
                          <span className="flex flex-wrap gap-1" data-col="english">
                            {englishTags(r).map((t) => (
                              <SquareTag key={t.label} tag={t} />
                            ))}
                          </span>
                        </td>
                        <td className="hidden px-3 py-2 align-middle sm:table-cell sm:px-4" data-col="hindi">
                          <SquareTag tag={hindiTag(r)} />
                        </td>
                        <td className="hidden px-4 py-2 align-middle text-cl-charcoal lg:table-cell" data-col="used-by" title={r.usedBy.join(", ") || undefined}>
                          {data.examsRead ? usedByLabel(r.usedBy) : "–"}
                        </td>
                        <td className="hidden whitespace-nowrap px-4 py-2 align-middle text-cl-slate md:table-cell" data-col="updated">
                          {updated ?? "–"}
                        </td>
                        <td className="px-3 py-2 text-right align-middle sm:px-4">
                          <Link
                            href={`/admin/lessons/${r.id}`}
                            className="focus-ring inline-flex min-h-12 items-center whitespace-nowrap rounded-control px-3 font-semibold text-cl-blue-text hover:bg-cl-blue-tint adm-btn-text"
                            data-open=""
                          >
                            Open<span className="sr-only">: {r.title}</span>
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {more > 0 && (
            <div className="border-t border-cl-line p-2">
              <button
                type="button"
                onClick={() => setLimit((n) => n + more)}
                className="focus-ring inline-flex min-h-12 items-center rounded-control px-3 text-body-sm font-semibold text-cl-blue-text hover:bg-cl-blue-tint adm-btn-text"
                data-show-more=""
              >
                Show {more} more
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
