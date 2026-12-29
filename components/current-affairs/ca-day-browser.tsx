"use client";

import { useMemo, useState } from "react";
import { categoryCounts, categoryLabel } from "@/lib/current-affairs/student-view";
import { CaStoryRow, type CaRowStory } from "./ca-story-row";

/**
 * CA-8.3 day page: category chips + search over the day's published stories (owner mockup "Day page"). Filtering only —
 * the list arrives from the server already restricted to published stories; nothing is fetched here.
 */
export function CaDayBrowser({ stories }: { stories: CaRowStory[] }) {
  const [cat, setCat] = useState<string>("ALL");
  const [q, setQ] = useState("");
  const counts = useMemo(() => categoryCounts(stories.map((s) => s.category)), [stories]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return stories.filter((s) => {
      if (cat !== "ALL" && s.category !== cat) return false;
      if (!needle) return true;
      return [s.headline, s.summaryMd, ...s.keyPoints, ...s.exams].some((t) => t.toLowerCase().includes(needle));
    });
  }, [stories, cat, q]);

  return (
    <div data-ca-day-browser="">
      <div className="cas-tools">
        <input
          type="search"
          className="cas-search"
          placeholder="Search stories"
          aria-label="Search stories"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="cas-chips" role="group" aria-label="Filter by category">
        <button type="button" className="cas-chip" aria-pressed={cat === "ALL"} onClick={() => setCat("ALL")}>
          All {stories.length}
        </button>
        {counts.map((c) => (
          <button key={c.category} type="button" className="cas-chip" aria-pressed={cat === c.category} onClick={() => setCat(c.category)} data-ca-chip={c.category}>
            {categoryLabel(c.category)} {c.count}
          </button>
        ))}
      </div>
      <div className="cas-card">
        {shown.length > 0 ? (
          <ul className="cas-list" aria-live="polite">
            {shown.map((s) => (
              <CaStoryRow key={s.id} story={s} showExams />
            ))}
          </ul>
        ) : (
          <p className="cas-none" aria-live="polite">
            No story matches.{" "}
            <button
              type="button"
              className="cas-link"
              onClick={() => {
                setCat("ALL");
                setQ("");
              }}
            >
              Show all stories
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
