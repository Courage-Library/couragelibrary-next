/**
 * FEEDBACK-FILTER (owner, 5 Dec 2026): the /admin/feedback date + source filter — pure (no env, no I/O; offline-tested
 * by scripts/test_feedback1.cjs F-13 … F-16).
 *   - URL params ?from=YYYY-MM-DD&to=YYYY-MM-DD&src=ainexus|booth|other, so a filtered view can be bookmarked
 *   - strict: a real calendar date in [FEEDBACK_MIN_DAY, FEEDBACK_MAX_DAY] (future days inside it are fine: the expo day
 *     can be chosen before it starts), BOTH ends present and from ≤ to; anything else (bad, one end missing, reversed,
 *     repeated param) → "All" with `ignored` set, never a guess
 *   - days are India time: a day is 00:00:00.000–23:59:59.999 IST = [day 00:00 IST, next day 00:00 IST) → UTC
 */
export const EXPO_DAY = "2026-12-07";
export const FEEDBACK_MIN_DAY = "2026-01-01";
export const FEEDBACK_MAX_DAY = "2027-12-31";
export const FEEDBACK_SOURCES = ["ainexus", "booth", "other"] as const;
export type FeedbackSource = "all" | (typeof FEEDBACK_SOURCES)[number];
/** ADMIN-UX-13 (item 151): ?show= — with a comment / rating 1–2 (default all) */
export const FEEDBACK_SHOWS = ["comment", "low"] as const;
export type FeedbackShow = "all" | (typeof FEEDBACK_SHOWS)[number];
/** ADMIN-UX-13 (item 151): ?view= — one feedback source (default all). Only sources that exist: the Expo (visitor_feedback.source, migration 156) */
export const FEEDBACK_VIEWS = { expo: "ainexus-2026" } as const;
export type FeedbackView = "all" | keyof typeof FEEDBACK_VIEWS;

export interface FeedbackFilter {
  from: string | null;
  to: string | null;
  source: FeedbackSource;
  /** ADMIN-UX-13: absent = "all" */
  show?: FeedbackShow;
  /** ADMIN-UX-13: absent = "all" */
  view?: FeedbackView;
  /** a param was present but not valid → it was ignored (the page says so) */
  ignored: boolean;
}

export const SOURCE_LABELS: Record<FeedbackSource, string> = {
  all: "All sources",
  ainexus: "ainexus (printed QR)",
  booth: "booth (kiosk)",
  other: "Other refs",
};

const IST_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

type Param = string | string[] | undefined;

/** a real calendar day inside the allowed window, else null */
export function validDay(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = YMD.exec(v);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  if (v < FEEDBACK_MIN_DAY || v > FEEDBACK_MAX_DAY) return null;
  return v;
}

export function parseFeedbackFilter(sp: Record<string, Param>): FeedbackFilter {
  let ignored = false;
  let from: string | null = null;
  let to: string | null = null;
  if (sp.from !== undefined || sp.to !== undefined) {
    const f = validDay(sp.from);
    const t = validDay(sp.to);
    if (f && t && f <= t) {
      from = f;
      to = t;
    } else ignored = true;
  }
  let source: FeedbackSource = "all";
  if (sp.src !== undefined) {
    if (typeof sp.src === "string" && (FEEDBACK_SOURCES as readonly string[]).includes(sp.src)) source = sp.src as FeedbackSource;
    else ignored = true;
  }
  let show: FeedbackShow = "all";
  if (sp.show !== undefined) {
    if (typeof sp.show === "string" && (FEEDBACK_SHOWS as readonly string[]).includes(sp.show)) show = sp.show as FeedbackShow;
    else ignored = true;
  }
  let view: FeedbackView = "all";
  if (sp.view !== undefined) {
    if (typeof sp.view === "string" && Object.prototype.hasOwnProperty.call(FEEDBACK_VIEWS, sp.view)) view = sp.view as FeedbackView;
    else ignored = true;
  }
  return { from, to, source, show, view, ignored };
}

/** UTC instant of 00:00 IST on that day */
export const istDayStartMs = (day: string) => Date.parse(`${day}T00:00:00.000Z`) - IST_MS;

/** the query window: created_at ≥ gteIso AND created_at < ltIso */
export function istRange(from: string, to: string): { gteIso: string; ltIso: string } {
  return { gteIso: new Date(istDayStartMs(from)).toISOString(), ltIso: new Date(istDayStartMs(to) + DAY_MS).toISOString() };
}

/** today's date in India time */
export const istToday = (nowMs: number) => new Date(nowMs + IST_MS).toISOString().slice(0, 10);

export const sourceOf = (ref: string | null): Exclude<FeedbackSource, "all"> => (ref === "ainexus" || ref === "booth" ? ref : "other");

/** the same filter in code: the page summarises exactly the rows it lists */
export function applyFeedbackFilter<R extends { created_at: string; ref: string | null; comment?: string | null; rating?: number; source?: string | null }>(rows: readonly R[], f: FeedbackFilter): R[] {
  const show = f.show ?? "all";
  const view = f.view ?? "all";
  const range = f.from && f.to ? istRange(f.from, f.to) : null;
  const lo = range ? Date.parse(range.gteIso) : -Infinity;
  const hi = range ? Date.parse(range.ltIso) : Infinity;
  return rows.filter((r) => {
    const t = Date.parse(r.created_at);
    const showOk = show === "all" || (show === "comment" ? Boolean(r.comment && r.comment.trim()) : Number(r.rating) >= 1 && Number(r.rating) <= 2);
    const viewOk = view === "all" || (r.source ?? FEEDBACK_VIEWS.expo) === FEEDBACK_VIEWS[view];
    return t >= lo && t < hi && (f.source === "all" || sourceOf(r.ref) === f.source) && showOk && viewOk;
  });
}

/** "05 Dec" */
export const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00.000Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit", month: "short" });

/** "Showing 05 Dec – 07 Dec · 12 responses" (· the source when one is chosen) */
export function showingLine(f: FeedbackFilter, n: number): string {
  const dates = f.from && f.to ? (f.from === f.to ? dayLabel(f.from) : `${dayLabel(f.from)} – ${dayLabel(f.to)}`) : "all dates";
  const src = f.source === "all" ? "" : ` · ${SOURCE_LABELS[f.source]}`;
  const show = f.show === "comment" ? " · with a comment" : f.show === "low" ? " · rating 1–2" : "";
  const view = f.view === "expo" ? " · Expo" : "";
  return `Showing ${dates} · ${n} ${n === 1 ? "response" : "responses"}${src}${view}${show}`;
}

/** a bookmarkable /admin/feedback address for a filter */
export function feedbackHref(f: { from?: string | null; to?: string | null; source?: FeedbackSource; show?: FeedbackShow; view?: FeedbackView }): string {
  const q = new URLSearchParams();
  if (f.from && f.to) {
    q.set("from", f.from);
    q.set("to", f.to);
  }
  if (f.source && f.source !== "all") q.set("src", f.source);
  if (f.view && f.view !== "all") q.set("view", f.view);
  if (f.show && f.show !== "all") q.set("show", f.show);
  const s = q.toString();
  return s ? `/admin/feedback?${s}` : "/admin/feedback";
}
