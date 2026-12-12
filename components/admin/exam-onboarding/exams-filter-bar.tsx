"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { examsHref, type CategoryOption, type ExamListFilters, type ExamStatusFilter } from "@/lib/admin/exams-list-core";
import { btnSecondary, field } from "./exams-ui";

/**
 * ADMIN-UX-3: the bar above the exams table — All / Live / Draft switch with counts, search, category and
 * "Show internal (QA)" (OFF by default). It is a plain GET form: without JavaScript the Apply button submits it and the
 * switch is ordinary links. With JavaScript the page follows each change at once (search after a short pause).
 * Read-only: it only changes the address; the server filters.
 */
const SWITCH: Array<[ExamStatusFilter, string]> = [
  ["all", "All"],
  ["live", "Live"],
  ["draft", "Draft"],
];

export function ExamsFilterBar({ filters, counts, categories }: { filters: ExamListFilters; counts: Record<ExamStatusFilter, number>; categories: CategoryOption[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(filters.q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setQ(filters.q), [filters.q]);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const go = (patch: Partial<ExamListFilters>) => start(() => router.replace(examsHref(filters, patch), { scroll: false }));

  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center" data-exams-bar="" aria-busy={pending || undefined}>
      <nav aria-label="Exam status" className="flex w-full rounded-control border border-cl-line bg-cl-white p-0.5 sm:w-auto" data-status-switch="">
        {SWITCH.map(([key, label]) => {
          const on = filters.status === key;
          return (
            <Link
              key={key}
              href={examsHref(filters, { status: key })}
              scroll={false}
              aria-current={on ? "page" : undefined}
              className={cn(
                "focus-ring inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-body-sm font-semibold transition-colors duration-120 ease-standard sm:flex-none",
                on ? "bg-cl-charcoal text-cl-white" : "text-cl-slate hover:bg-cl-cloud hover:text-cl-charcoal",
              )}
              data-status={key}
            >
              {label}
              <span className="font-medium opacity-80">{counts[key]}</span>
            </Link>
          );
        })}
      </nav>

      <form
        method="get"
        action="/admin/exams"
        role="search"
        className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center"
        onSubmit={(e) => {
          e.preventDefault();
          if (timer.current) clearTimeout(timer.current);
          go({ q: q.trim() });
        }}
        data-exams-filters=""
      >
        {filters.status !== "all" && <input type="hidden" name="status" value={filters.status} />}
        <div className="relative min-w-0 flex-1 sm:min-w-56">
          <label htmlFor="exams-search" className="sr-only">
            Search exams
          </label>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cl-slate" />
          <input
            id="exams-search"
            type="search"
            name="q"
            value={q}
            maxLength={120}
            onChange={(e) => {
              const v = e.target.value;
              setQ(v);
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => go({ q: v.trim() }), 350);
            }}
            placeholder="Search exam, address or conducting body"
            className={cn(field, "w-full pl-9 font-normal")}
          />
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="exams-category" className="sr-only">
            Category
          </label>
          <select id="exams-category" name="category" defaultValue={filters.category} key={filters.category} onChange={(e) => go({ category: e.target.value })} className={cn(field, "w-full sm:w-52")}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <label htmlFor="exams-internal" className="inline-flex min-h-12 cursor-pointer items-center gap-2 text-body-sm text-cl-slate">
          <input
            id="exams-internal"
            type="checkbox"
            name="internal"
            value="1"
            defaultChecked={filters.internal}
            key={String(filters.internal)}
            onChange={(e) => go({ internal: e.target.checked })}
            className="focus-ring size-5 rounded-badge border-cl-line accent-cl-blue"
          />
          Show internal (QA)
        </label>
        <noscript>
          <button type="submit" className={btnSecondary}>
            Apply
          </button>
        </noscript>
      </form>
    </div>
  );
}
