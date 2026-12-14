import { ChipLink, chipRow } from "@/components/admin/inbox/ui";
import { field } from "@/components/admin/exam-onboarding/exams-ui";
import { FEEDBACK_MAX_DAY, FEEDBACK_MIN_DAY, feedbackHref, type FeedbackFilter, type FeedbackShow, type FeedbackView } from "@/lib/expo/feedback-filter";
import { activeWhen, FEEDBACK_ORIGINS, whenChips } from "@/lib/expo/feedback-view";

/**
 * FEEDBACK-FILTER: the /admin/feedback filter bar — server-rendered links + ONE plain GET form (it only changes the URL:
 * no action, no server action, no write). Days are India time (lib/expo/feedback-filter.ts).
 * ADMIN-UX-13 (item 151): three chip rows — Source (with counts; only sources that exist), When (Today / 7 / 30 days /
 * Custom, + the expo day when the Expo is chosen) and Show (All / With a comment / Rating 1–2, with counts).
 */
export interface FeedbackChipCounts {
  view: Record<FeedbackView, number>;
  show: Record<FeedbackShow, number>;
}

export function FeedbackFilterBar({ filter, nowMs, counts }: { filter: FeedbackFilter; nowMs: number; counts: FeedbackChipCounts }) {
  const view = filter.view ?? "all";
  const show = filter.show ?? "all";
  const keep = { from: filter.from, to: filter.to, source: filter.source, view, show };
  const when = whenChips(nowMs, view === "expo");
  const on = activeWhen(when, filter.from, filter.to);
  const label = "text-body-sm font-medium text-cl-slate";
  return (
    <div className="flex flex-col gap-3 rounded-card border border-cl-line bg-cl-white p-4" data-feedback-filter="">
      <div className="flex flex-col gap-1.5">
        <span className={label}>Source</span>
        <div className={chipRow} data-feedback-sources="">
          <ChipLink href={feedbackHref({ ...keep, view: "all" })} on={view === "all"} label="All sources" count={counts.view.all} />
          {FEEDBACK_ORIGINS.map((o) => (
            <ChipLink key={o.key} href={feedbackHref({ ...keep, view: o.key })} on={view === o.key} label={o.label} count={counts.view[o.key]} />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className={label}>When (India time)</span>
        <div className="flex flex-wrap items-center gap-2" data-feedback-when="">
          {when.map((c) => (
            <ChipLink key={c.key} href={feedbackHref({ ...keep, from: c.from, to: c.to })} on={on === c.key} label={c.label} />
          ))}
          <details className="group" open={on === "custom"}>
            <summary className={`focus-ring inline-flex min-h-10 cursor-pointer list-none items-center rounded-full border px-3.5 text-body-sm ${on === "custom" ? "border-cl-blue bg-cl-blue-tint font-semibold text-cl-blue-text" : "border-cl-line bg-cl-white font-medium text-cl-charcoal hover:bg-cl-cloud"}`} data-feedback-custom="">
              Custom
            </summary>
            <form method="get" className="mt-2 flex flex-wrap items-end gap-2" data-feedback-range="">
              <label className="flex flex-col gap-1 text-body-sm text-cl-slate">
                From
                <input type="date" name="from" min={FEEDBACK_MIN_DAY} max={FEEDBACK_MAX_DAY} defaultValue={filter.from ?? ""} className={field} />
              </label>
              <label className="flex flex-col gap-1 text-body-sm text-cl-slate">
                To
                <input type="date" name="to" min={FEEDBACK_MIN_DAY} max={FEEDBACK_MAX_DAY} defaultValue={filter.to ?? ""} className={field} />
              </label>
              {filter.source !== "all" && <input type="hidden" name="src" value={filter.source} />}
              {view !== "all" && <input type="hidden" name="view" value={view} />}
              {show !== "all" && <input type="hidden" name="show" value={show} />}
              <button type="submit" className="focus-ring inline-flex h-12 items-center rounded-control border border-cl-line bg-cl-white px-4 text-body-sm font-semibold text-cl-charcoal hover:bg-cl-cloud">
                Apply
              </button>
            </form>
          </details>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className={label}>Show</span>
        <div className={chipRow} data-feedback-show="">
          <ChipLink href={feedbackHref({ ...keep, show: "all" })} on={show === "all"} label="All" count={counts.show.all} />
          <ChipLink href={feedbackHref({ ...keep, show: "comment" })} on={show === "comment"} label="With a comment" count={counts.show.comment} />
          <ChipLink href={feedbackHref({ ...keep, show: "low" })} on={show === "low"} label="Rating 1–2" count={counts.show.low} />
        </div>
      </div>
    </div>
  );
}
