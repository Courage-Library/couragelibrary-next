import { requireAdminPage } from "@/lib/auth/require-admin";
import { FEEDBACK_ADMIN_LIMIT, listFeedback } from "@/lib/expo/feedback-store.server";
import { summarizeFeedback } from "@/lib/expo/feedback-summary";
import { applyFeedbackFilter, istRange, parseFeedbackFilter, showingLine } from "@/lib/expo/feedback-filter";
import { FeedbackDashboard } from "@/components/admin/feedback/feedback-dashboard";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";

export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * FEEDBACK-1 /admin/feedback — READ-ONLY view of visitor feedback (staff + admin). Newest first, bounded; the columns
 * read are the visitor's answers + source + ref only (never hashes, ids or user ids). No edit, no delete.
 * FEEDBACK-FILTER: ?from / ?to (IST days) and ?src filter the read on the server; the cards and the list are built from
 * the SAME filtered rows (applyFeedbackFilter), so the counts always match the list.
 * ADMIN-UX-13 (item 151): "Feedback" (was "Expo feedback"; the address is unchanged) — every source that exists today (the
 * Expo), ?view= / ?show= chips, numbers + blue bars, and "Download CSV" for an admin only (decided here).
 */
export default async function AdminFeedbackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireAdminPage({ permission: "feedback.view", path: "/admin/feedback" });
  const filter = parseFeedbackFilter(await searchParams);
  const now = Date.now();
  const read = await listFeedback(filter.from && filter.to ? istRange(filter.from, filter.to) : null, filter.source);
  const rows = read === null ? null : applyFeedbackFilter(read, filter);
  if (rows === null || read === null) {
    return (
      <div className="flex flex-col gap-2">
        <StudioPageHeader title="Feedback" description="Feedback could not be loaded right now. Try again in a minute." />
      </div>
    );
  }
  const s = summarizeFeedback(rows);
  // the chip counts: the same read, with only that one chip changed
  const n = (over: Partial<typeof filter>) => applyFeedbackFilter(read, { ...filter, ...over }).length;
  const counts = { view: { all: n({ view: "all" }), expo: n({ view: "expo" }) }, show: { all: n({ show: "all" }), comment: n({ show: "comment" }), low: n({ show: "low" }) } };
  return (
    <FeedbackDashboard
      rows={rows}
      summary={s}
      filter={filter}
      showing={showingLine(filter, s.total)}
      counts={counts}
      nowMs={now}
      canDownload={ctx.can("students.view_basic")}
      limitNote={read.length >= FEEDBACK_ADMIN_LIMIT ? `Newest ${FEEDBACK_ADMIN_LIMIT} shown.` : null}
    />
  );
}
