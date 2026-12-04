/**
 * TEST-CONTENT-PUBLIC-COUNT (owner, 2026-12-04): a Current Affairs topic is a live feed, not a course lesson — the exam
 * page and the course show the SAME row for it:
 *   - at least 1 published Current Affairs article → "Current affairs: live feed", linking /current-affairs
 *   - none (or the count could not be read)       → "Coming soon", no link (never a link to an empty feed)
 * Its lessons are counted nowhere (migration 155: the exam page lesson number = the course's "lessons ready").
 * Pure: safe in client and server components. Gate: scripts/test_test_content_155.cjs.
 */
import { CURRENT_AFFAIRS_HREF } from "@/lib/learning/course-structure";

export const CURRENT_AFFAIRS_LIVE_LABEL = "Current affairs: live feed";
export const CURRENT_AFFAIRS_SOON_LABEL = "Coming soon";

export interface CurrentAffairsRow {
  live: boolean;
  label: string;
  href: string | null;
}

export function currentAffairsRow(publishedArticles: number | null | undefined): CurrentAffairsRow {
  return typeof publishedArticles === "number" && publishedArticles > 0
    ? { live: true, label: CURRENT_AFFAIRS_LIVE_LABEL, href: CURRENT_AFFAIRS_HREF }
    : { live: false, label: CURRENT_AFFAIRS_SOON_LABEL, href: null };
}

/**
 * An exam-page syllabus unit is a Current Affairs unit when EVERY master topic it maps is the "current-affairs" topic
 * (its hierarchy path <subject>.current-affairs…) — the read-model form of the course's isCurrentAffairsPath rule.
 */
export const isCurrentAffairsUnit = (topics: ReadonlyArray<{ slug: string }>): boolean => topics.length > 0 && topics.every((t) => t.slug === "current-affairs");
