/**
 * CA-8.3 — pure helpers for the student Current Affairs pages (dashboard card, day page, story page). No I/O, no React:
 * gated by scripts/test_ca8_3.cjs.
 *
 * Isolation rule (the same as lib/seo/ca-sitemap.ts isListableCa): a story is shown only when the article is PUBLISHED,
 * has a published-version pointer, and the pointed-to version is itself PUBLISHED. The reads filter on this already; the
 * pages check it again on every row, so a draft can never be rendered even if a read were ever widened.
 * Dates are India time (IST, UTC+05:30): "today", the calendar and "future" all use the IST calendar day.
 */
import type { CurrentAffairsCategory, CurrentAffairsSourceTier } from "@/types/current-affairs";

/** Student CA URLs (canonical paths). Kept here, import-free, because client components render links with them. */
export const CA_HUB_PATH = "/current-affairs";
export const caDayPath = (date: string) => `/current-affairs/date/${date}`;
export const caMonthPath = (month: string) => `/current-affairs/month/${month}`;
export const caStoryPath = (slug: string) => `/current-affairs/${encodeURIComponent(slug)}`;
export const caStoryImagePath = (slug: string) => `${caStoryPath(slug)}/opengraph-image`;

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_RE = /^\d{4}-\d{2}$/;
const IST_MS = 330 * 60 * 1000;

/** The 12 canonical categories, in the order the chips show them. */
export const CA_CATEGORY_LABEL: Record<CurrentAffairsCategory, string> = {
  NATIONAL: "National",
  INTERNATIONAL: "International",
  ECONOMY: "Economy",
  DEFENCE: "Defence",
  SCIENCE_TECH: "Science & Tech",
  ENVIRONMENT: "Environment",
  GOVT_SCHEMES: "Govt schemes",
  SPORTS: "Sports",
  AWARDS_HONOURS: "Awards",
  PERSONS_IN_NEWS: "Persons in news",
  IMPORTANT_DAYS: "Important days",
  STATE_SPECIFIC: "State-specific",
};
export const CA_CATEGORY_ORDER = Object.keys(CA_CATEGORY_LABEL) as CurrentAffairsCategory[];

/** Tag colour family per category (route stylesheet ca-student.css: cas-tag--<tone>). */
export const CA_CATEGORY_TONE: Record<CurrentAffairsCategory, "nat" | "eco" | "int" | "def" | "sci" | "sch" | "env" | "neu"> = {
  NATIONAL: "nat",
  INTERNATIONAL: "int",
  ECONOMY: "eco",
  DEFENCE: "def",
  SCIENCE_TECH: "sci",
  ENVIRONMENT: "env",
  GOVT_SCHEMES: "sch",
  SPORTS: "neu",
  AWARDS_HONOURS: "neu",
  PERSONS_IN_NEWS: "neu",
  IMPORTANT_DAYS: "neu",
  STATE_SPECIFIC: "neu",
};

export function categoryLabel(c: string): string {
  return (CA_CATEGORY_LABEL as Record<string, string>)[c] ?? "Current affairs";
}
export function categoryTone(c: string): string {
  return (CA_CATEGORY_TONE as Record<string, string>)[c] ?? "neu";
}

/** Short source-tier wording for the story page ("Tier 1, official"). */
export const CA_SOURCE_TIER_LABEL: Record<CurrentAffairsSourceTier, string> = {
  TIER_1: "Tier 1, official",
  TIER_2: "Tier 2, public institution",
  TIER_3: "Tier 3, national media",
  TIER_4: "Tier 4, secondary",
};
export function sourceTierLabel(t: string): string {
  return (CA_SOURCE_TIER_LABEL as Record<string, string>)[t] ?? "Source";
}

// ------------------------------------------------------------------------------------------------ dates (IST)
export function istToday(nowMs: number = Date.now()): string {
  return new Date(nowMs + IST_MS).toISOString().slice(0, 10);
}
/** A real calendar day in YYYY-MM-DD (2026-02-30 is refused). */
export function isDay(s: unknown): s is string {
  if (typeof s !== "string" || !DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export function isMonth(s: unknown): s is string {
  return typeof s === "string" && MONTH_RE.test(s) && Number(s.slice(5, 7)) >= 1 && Number(s.slice(5, 7)) <= 12;
}
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}
export function addMonths(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 7);
}
export function lastDayOfMonth(month: string): string {
  return addDays(`${addMonths(month, 1)}-01`, -1);
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "30 Dec 2026" */
export function dayLabel(day: string): string {
  if (!isDay(day)) return day;
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
}
/** "30 Dec" */
export function shortDayLabel(day: string): string {
  if (!isDay(day)) return day;
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}
/** "December 2026" */
export function monthLabel(month: string): string {
  if (!isMonth(month)) return month;
  return `${MONTHS_LONG[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}
export function weekdayOf(day: string): string {
  return WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
}
/** The date pill: "Today" for today (IST), else "30 Dec". */
export function pillLabel(day: string, today: string): string {
  return day === today ? "Today" : shortDayLabel(day);
}

export type CalendarCell =
  | { kind: "blank" }
  | { kind: "day"; day: string; n: number; state: "has" | "none" | "future"; selected: boolean };

/**
 * One month grid, weeks starting Sunday. A day after today (IST) is "future" (shown, never a link); a day with at least
 * one published story is "has" (a dot); every other past day is "none" (still a link: its page says nothing was published).
 */
export function monthGrid(month: string, publishedDays: ReadonlySet<string>, today: string, selected: string | null): CalendarCell[][] {
  const first = `${month}-01`;
  const last = lastDayOfMonth(month);
  const lead = new Date(`${first}T00:00:00Z`).getUTCDay();
  const cells: CalendarCell[] = Array.from({ length: lead }, () => ({ kind: "blank" as const }));
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const state = d > today ? "future" : publishedDays.has(d) ? "has" : "none";
    cells.push({ kind: "day", day: d, n: Number(d.slice(8, 10)), state, selected: d === selected });
  }
  while (cells.length % 7) cells.push({ kind: "blank" });
  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// ------------------------------------------------------------------------------------------------ rows → view
/** The fields a story row needs for the isolation check. */
export type IsolationRow = {
  status: string | null;
  published_version_id: string | null;
  slug: string | null;
  published_version: { status: string | null } | null | undefined;
};
export function isRenderableStory(row: IsolationRow | null | undefined): boolean {
  return Boolean(
    row &&
      row.status === "PUBLISHED" &&
      typeof row.published_version_id === "string" &&
      row.published_version_id.length > 0 &&
      typeof row.slug === "string" &&
      row.slug.trim().length > 0 &&
      row.published_version &&
      typeof row.published_version === "object" &&
      row.published_version.status === "PUBLISHED",
  );
}

/** A key fact "Repo rate: 5.25% (unchanged)" → a table row; a fact with no short label stays one line. */
export function splitFact(fact: string): { label: string | null; value: string } {
  const t = String(fact || "").replace(/\s+/g, " ").trim();
  const i = t.indexOf(":");
  if (i > 0 && i <= 40 && t.slice(i + 1).trim().length > 0) return { label: t.slice(0, i).trim(), value: t.slice(i + 1).trim() };
  return { label: null, value: t };
}

export function asStringList(v: unknown): string[] {
  let x = v;
  if (typeof x === "string") {
    try {
      x = JSON.parse(x);
    } catch {
      return [];
    }
  }
  return Array.isArray(x) ? x.filter((s): s is string => typeof s === "string" && s.trim().length > 0).map((s) => s.trim()) : [];
}

/** Plain text of a markdown summary (for a one-line teaser / description); never HTML. */
export function plainText(md: string): string {
  return String(md || "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#*_`>~|]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The teaser under a headline: the first key point, else the summary's text. */
export function teaserOf(keyPoints: readonly string[], summaryMd: string): string {
  return keyPoints[0] ?? plainText(summaryMd);
}

/** Page states: a read that failed is never shown as "nothing published". */
export type ReadState = "ok" | "empty" | "error";
export function readState(error: boolean, count: number): ReadState {
  return error ? "error" : count > 0 ? "ok" : "empty";
}

/** Count per category, in chip order, only categories that have stories. */
export function categoryCounts(categories: readonly string[]): Array<{ category: CurrentAffairsCategory; count: number }> {
  return CA_CATEGORY_ORDER.map((category) => ({ category, count: categories.filter((c) => c === category).length })).filter((x) => x.count > 0);
}
