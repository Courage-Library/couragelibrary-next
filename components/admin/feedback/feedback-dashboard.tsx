import { CountCard, FoldedBars, panelCard } from "@/components/admin/inbox/ui";
import { FeedbackFilterBar, type FeedbackChipCounts } from "@/components/admin/feedback-filter-bar";
import { FeedbackList } from "@/components/admin/feedback/feedback-list";
import { EXPO_FEEDBACK_COPY as F } from "@/content/expo/feedback-copy";
import type { FeedbackFilter } from "@/lib/expo/feedback-filter";
import type { FeedbackSummary } from "@/lib/expo/feedback-summary";
import { byCameFrom, bySource, ratingCounts, type FeedbackRowLike } from "@/lib/expo/feedback-view";

/**
 * ADMIN-UX-13 (item 151): the Feedback page body — server-safe (no hooks), READ-ONLY. Everything is drawn from the rows the
 * page passes (the SAME filtered rows as the summary and the "Showing" line). All view: responses + average, ratings,
 * by source, the list. Expo view: by role, impressed most by, came from, the list. Rows with 0 are folded; numbers +
 * blue bars (no stars, no amber). "Download CSV" only when the server says the viewer is an admin.
 */
const label = (list: ReadonlyArray<{ value: string; label: string }>, v: string) => list.find((o) => o.value === v)?.label ?? v;

function Block({ title, children, ...data }: { title: string; children: React.ReactNode } & { [k: `data-${string}`]: string }) {
  return (
    <section className={`${panelCard} flex flex-col gap-3 p-4`} {...data}>
      <h2 className="text-body font-semibold text-cl-charcoal">{title}</h2>
      {children}
    </section>
  );
}

export function FeedbackDashboard({
  rows,
  summary,
  filter,
  showing,
  counts,
  nowMs,
  canDownload,
  limitNote,
}: {
  rows: FeedbackRowLike[];
  summary: FeedbackSummary;
  filter: FeedbackFilter;
  showing: string;
  counts: FeedbackChipCounts;
  nowMs: number;
  canDownload: boolean;
  limitNote: string | null;
}) {
  const expo = filter.view === "expo";
  const s = summary;
  return (
    <div className="flex max-w-6xl flex-col gap-5 pb-12" data-admin-feedback="">
      <header>
        <h1 className="text-h1 font-semibold text-cl-charcoal">Feedback</h1>
        <p className="mt-1 text-body-sm text-cl-slate">What visitors told us. Read-only; visitors are anonymous; times are India time.{limitNote ? ` ${limitNote}` : ""}</p>
      </header>
      <FeedbackFilterBar filter={filter} nowMs={nowMs} counts={counts} />
      <p className="text-body-sm font-medium text-cl-charcoal" data-feedback-showing="">
        {showing}
        {filter.ignored && <span className="text-cl-slate"> · an invalid filter in the address was ignored</span>}
      </p>

      <div className="grid grid-cols-2 gap-3">
        <CountCard label="Responses" value={s.total} />
        <div className={`${panelCard} flex flex-col gap-1 p-4`} data-count-card="">
          <span className="text-body-sm font-medium text-cl-slate">Average rating</span>
          <span className="text-[28px] font-bold leading-tight tabular-nums text-cl-charcoal" data-feedback-average="">
            {s.averageRating ?? "—"}
            <span className="ml-1 text-body font-medium text-cl-slate">/ 5</span>
          </span>
        </div>
      </div>

      {expo ? (
        <div className="grid gap-4 lg:grid-cols-3" data-feedback-expo="">
          <Block title="By role" data-feedback-roles="">
            <FoldedBars label="By role" total={s.total} rows={s.byRole.map((r) => ({ label: label(F.roles, r.key), count: r.count }))} />
          </Block>
          <Block title="Impressed most by" data-feedback-liked="">
            <FoldedBars label="Impressed most by" total={s.total} rows={s.byLiked.map((r) => ({ label: r.key === "NONE" ? "Not chosen" : label(F.liked, r.key), count: r.count }))} />
          </Block>
          <Block title="Came from" data-feedback-came-from="">
            <FoldedBars label="Came from" total={s.total} rows={byCameFrom(rows)} />
          </Block>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2" data-feedback-all="">
          <Block title="Ratings" data-feedback-ratings="">
            <FoldedBars label="Ratings" total={s.total} rows={ratingCounts(rows).map((r) => ({ label: `Rating ${r.rating}`, count: r.count }))} />
          </Block>
          <Block title="By source" data-feedback-by-source="">
            <FoldedBars label="By source" total={s.total} rows={bySource(rows)} />
          </Block>
        </div>
      )}

      <FeedbackList rows={rows} canDownload={canDownload} fileName={`feedback-${filter.from ?? "all"}-${filter.to ?? "time"}.csv`} />
    </div>
  );
}
