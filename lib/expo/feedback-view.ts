/**
 * ADMIN-UX-13 (item 151): Admin › Feedback — pure helpers (no env, no I/O; the offline gate ADMIN-UX-13 loads them).
 *   - FEEDBACK_ORIGINS: every feedback source that EXISTS today — only the Expo (AI NEXUS 2026, visitor_feedback.source
 *     'ainexus-2026', migration 156). No invented sources: a new one is added here only when its table / value exists.
 *   - "When" chips (Today / 7 days / 30 days / Custom, + the expo day when the Expo is chosen), built as from–to IST days
 *     on the existing FEEDBACK-FILTER (lib/expo/feedback-filter.ts).
 *   - the extra breakdowns (ratings 1–5, by source, "Came from") and the CSV (admin only — the page decides).
 * Visitors are anonymous: no hash, id or user id is ever read, shown or exported.
 */
import { EXPO_DAY, istToday, sourceOf } from "./feedback-filter";
import { istStamp } from "@/lib/admin/students-view";

export { istStamp };

/**
 * = EXPO_FEEDBACK_SOURCE (lib/expo/feedback.ts). Not imported from there: that module uses node:crypto and this one is
 * also loaded in the browser. The gate ADMIN-UX-13 checks the two values are equal and match the migration 156 CHECK.
 */
export const EXPO_FEEDBACK_SOURCE = "ainexus-2026";

export const FEEDBACK_ORIGINS = [{ key: "expo", label: "Expo · AI NEXUS 2026", dbSource: EXPO_FEEDBACK_SOURCE }] as const;
export type FeedbackOrigin = (typeof FEEDBACK_ORIGINS)[number]["key"];

export const originLabel = (dbSource: string | null | undefined) => FEEDBACK_ORIGINS.find((o) => o.dbSource === dbSource)?.label ?? "Other";

/** "Came from" (the ?ref= of the Expo link) */
export const CAME_FROM_LABELS = { ainexus: "Printed QR", booth: "Booth kiosk", other: "Other links" } as const;
export const cameFrom = (ref: string | null) => CAME_FROM_LABELS[sourceOf(ref)];

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (nowMs: number, back: number) => istToday(nowMs - back * DAY_MS);

export interface WhenChip {
  key: "all" | "today" | "7d" | "30d" | "expo" | "custom";
  label: string;
  from: string | null;
  to: string | null;
}

/** the "When" chips; the expo day only when the Expo is the chosen source */
export function whenChips(nowMs: number, expoChosen: boolean): WhenChip[] {
  const today = istToday(nowMs);
  const chips: WhenChip[] = [
    { key: "all", label: "All time", from: null, to: null },
    { key: "today", label: "Today", from: today, to: today },
    { key: "7d", label: "Last 7 days", from: day(nowMs, 6), to: today },
    { key: "30d", label: "Last 30 days", from: day(nowMs, 29), to: today },
  ];
  if (expoChosen) chips.push({ key: "expo", label: "Mon 7 Dec (expo day)", from: EXPO_DAY, to: EXPO_DAY });
  return chips;
}

/** which chip the current from–to is (a range no chip has = Custom) */
export function activeWhen(chips: WhenChip[], from: string | null, to: string | null): WhenChip["key"] {
  return chips.find((c) => c.from === from && c.to === to)?.key ?? "custom";
}

export interface FeedbackRowLike {
  created_at: string;
  source?: string | null;
  visitor_role: string;
  rating: number;
  liked: string | null;
  would_use: string;
  comment: string | null;
  ref: string | null;
}

/** ratings 5 → 1 */
export function ratingCounts(rows: readonly FeedbackRowLike[]): Array<{ rating: number; count: number }> {
  return [5, 4, 3, 2, 1].map((rating) => ({ rating, count: rows.filter((r) => Number(r.rating) === rating).length }));
}

export function bySource(rows: readonly FeedbackRowLike[]): Array<{ label: string; count: number }> {
  return FEEDBACK_ORIGINS.map((o) => ({ label: o.label, count: rows.filter((r) => (r.source ?? EXPO_FEEDBACK_SOURCE) === o.dbSource).length }));
}

export function byCameFrom(rows: readonly FeedbackRowLike[]): Array<{ label: string; count: number }> {
  return (Object.keys(CAME_FROM_LABELS) as Array<keyof typeof CAME_FROM_LABELS>).map((k) => ({ label: CAME_FROM_LABELS[k], count: rows.filter((r) => sourceOf(r.ref) === k).length }));
}

const CSV_COLUMNS = ["Date (IST)", "Source", "Came from", "Role", "Rating", "Impressed most by", "Would use", "Comment"] as const;
const cell = (v: string) => (/[",\n\r]/.test(v) || /^[=+\-@]/.test(v) ? `"${(/^[=+\-@]/.test(v) ? "'" : "") + v.replace(/"/g, '""')}"` : v);

/** the CSV of the rows on screen — the visitor's answers only (never a hash, id or user id); formula-safe cells */
export function feedbackCsv(rows: readonly FeedbackRowLike[], label: { role: (v: string) => string; liked: (v: string | null) => string; wouldUse: (v: string) => string }): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const r of rows) {
    lines.push(
      [istStamp(r.created_at), originLabel(r.source ?? EXPO_FEEDBACK_SOURCE), cameFrom(r.ref), label.role(r.visitor_role), String(r.rating), label.liked(r.liked), label.wouldUse(r.would_use), r.comment ?? ""]
        .map((v) => cell(String(v)))
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
