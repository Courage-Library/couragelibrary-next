"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { lessonLine, plural, searchLessons, type LearnSubject } from "@/lib/learning/learn-index";

/** The island's own plain class names (the shared Learn stylesheet, lesson-reader.css, styles them under
 * [data-learn-index]; the page imports it). Not a CSS Module: no class-name map for the whole tab in client JS. */
const l = { chev: "lx-chev", count: "lx-count", item: "lx-item", line: "lx-line", lineMeta: "lx-line-meta", lineText: "lx-line-text", lineTitle: "lx-line-title", link: "lx-link", rows: "lx-rows", search: "lx-search", searchIcon: "lx-search-icon", searchInput: "lx-search-input" } as const;

/**
 * UI-4 LEARN (owner D1–D15, 1 Jan 2027): the Learn tab's ONLY client island — the simple search over the lessons already
 * loaded (no new search system). With an empty query it shows the server-rendered page it wraps (`children`: the tab or
 * the subject screen, no client code); with a query, the matching lessons as register rows. Every lesson is free: no lock,
 * no Pro tag.
 */
export function LearnSearch({ subjects, allLessonsHref, initialQuery = "", children }: { subjects: LearnSubject[]; allLessonsHref: string | null; initialQuery?: string; children: ReactNode }) {
  const [q, setQ] = useState(initialQuery);
  const hits = useMemo(() => searchLessons(subjects, q), [subjects, q]);
  const searching = q.trim().length > 0;
  return (
    <div data-learn-list="">
      <label className={l.search}>
        <span className="sr-only">Search lessons</span>
        <Search aria-hidden="true" size={16} className={l.searchIcon} />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lessons, e.g. &quot;percentage&quot;" className={l.searchInput} data-learn-search="" />
      </label>
      {searching ? (
        <section aria-live="polite" data-learn-results="">
          <p className={l.count}>{hits.length ? plural(hits.length, "lesson") : "No lesson matches that yet."}</p>
          {hits.length > 0 && (
            <ul className={l.rows}>
              {hits.map((h) => (
                <li key={h.id} className={l.item}>
                  <Link href={h.href} className={l.line} data-learn-lesson="" data-learn-status={h.status}>
                    <span className={l.lineText}>
                      <span className={l.lineTitle}>{h.title}</span>
                      <span className={l.lineMeta}>{lessonLine(h, true)}</span>
                    </span>
                    <span className={l.chev} aria-hidden="true">
                      ›
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {allLessonsHref && (
            <Link href={`${allLessonsHref}&${new URLSearchParams({ q: q.trim() })}`} className={l.link} data-learn-search-all="">
              Search all exams
            </Link>
          )}
        </section>
      ) : (
        children
      )}
    </div>
  );
}
