import Link from "next/link";
import { cn } from "@/components/ui/cn";
import {
  EXPO_DAY,
  FEEDBACK_MAX_DAY,
  FEEDBACK_MIN_DAY,
  FEEDBACK_SOURCES,
  SOURCE_LABELS,
  feedbackHref,
  type FeedbackFilter,
  type FeedbackSource,
} from "@/lib/expo/feedback-filter";

/**
 * FEEDBACK-FILTER: the /admin/feedback filter bar — server-rendered links + ONE plain GET form (it only changes the URL:
 * no action, no server action, no write). Days are India time (lib/expo/feedback-filter.ts).
 */
const chip = (active: boolean) =>
  cn(
    "rounded-full border px-3 py-1 text-sm",
    active ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 text-slate-700 hover:border-slate-500",
  );

export function FeedbackFilterBar({ filter, today }: { filter: FeedbackFilter; today: string }) {
  const src = filter.source;
  const isDay = (d: string) => filter.from === d && filter.to === d;
  const dates: Array<{ label: string; href: string; active: boolean; key: string }> = [
    { key: "all", label: "All", href: feedbackHref({ source: src }), active: !filter.from },
    { key: "today", label: "Today", href: feedbackHref({ from: today, to: today, source: src }), active: isDay(today) },
    { key: "expo", label: "Mon 7 Dec (expo day)", href: feedbackHref({ from: EXPO_DAY, to: EXPO_DAY, source: src }), active: isDay(EXPO_DAY) },
  ];
  const sources: FeedbackSource[] = ["all", ...FEEDBACK_SOURCES];
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-4" data-feedback-filter="">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-600">Date (IST)</span>
        {dates.map((d) => (
          <Link key={d.key} href={d.href} className={chip(d.active)} aria-current={d.active ? "page" : undefined} data-feedback-chip={d.key}>
            {d.label}
          </Link>
        ))}
        <form method="get" className="flex flex-wrap items-center gap-2" data-feedback-range="">
          <label className="text-sm text-slate-600">
            From{" "}
            <input type="date" name="from" min={FEEDBACK_MIN_DAY} max={FEEDBACK_MAX_DAY} defaultValue={filter.from ?? ""} className="rounded border border-slate-300 px-2 py-1" />
          </label>
          <span aria-hidden="true">–</span>
          <label className="text-sm text-slate-600">
            To{" "}
            <input type="date" name="to" min={FEEDBACK_MIN_DAY} max={FEEDBACK_MAX_DAY} defaultValue={filter.to ?? ""} className="rounded border border-slate-300 px-2 py-1" />
          </label>
          {src !== "all" && <input type="hidden" name="src" value={src} />}
          <button type="submit" className="rounded-full border border-slate-300 px-3 py-1 text-sm hover:border-slate-500">
            Apply
          </button>
        </form>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-600">Source</span>
        {sources.map((s) => (
          <Link
            key={s}
            href={feedbackHref({ from: filter.from, to: filter.to, source: s })}
            className={chip(src === s)}
            aria-current={src === s ? "page" : undefined}
            data-feedback-source={s}
          >
            {s === "all" ? "All" : SOURCE_LABELS[s]}
          </Link>
        ))}
      </div>
    </div>
  );
}
