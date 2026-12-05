import { requireAdminPage } from "@/lib/auth/require-admin";
import { FEEDBACK_ADMIN_LIMIT, listFeedback } from "@/lib/expo/feedback-store.server";
import { summarizeFeedback } from "@/lib/expo/feedback-summary";
import { EXPO_FEEDBACK_COPY as F } from "@/content/expo/feedback-copy";
import { applyFeedbackFilter, istRange, istToday, parseFeedbackFilter, showingLine } from "@/lib/expo/feedback-filter";
import { FeedbackFilterBar } from "@/components/admin/feedback-filter-bar";

export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * FEEDBACK-1 /admin/feedback — READ-ONLY view of the /expo visitor feedback (staff + admin). Newest first, bounded; the
 * columns shown are the visitor's answers + ref only (never hashes, ids or user ids). No edit, no delete.
 * FEEDBACK-FILTER: ?from / ?to (IST days) and ?src filter the read on the server; the cards and the table are built from
 * the SAME filtered rows (applyFeedbackFilter), so the counts always match the list.
 */
const label = (list: ReadonlyArray<{ value: string; label: string }>, v: string | null) => (v ? (list.find((o) => o.value === v)?.label ?? v) : "—");
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export default async function AdminFeedbackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage({ allowStaff: true, path: "/admin/feedback" });
  const filter = parseFeedbackFilter(await searchParams);
  const today = istToday(Date.now());
  const read = await listFeedback(filter.from && filter.to ? istRange(filter.from, filter.to) : null, filter.source);
  const rows = read === null ? null : applyFeedbackFilter(read, filter);
  if (rows === null) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">Expo feedback</h1>
        <p className="text-slate-600">Feedback could not be loaded right now. Try again in a minute.</p>
      </div>
    );
  }
  const s = summarizeFeedback(rows);
  return (
    <div className="space-y-6" data-admin-feedback="">
      <div>
        <h1 className="text-xl font-semibold">Expo feedback</h1>
        <p className="text-sm text-slate-600">AI NEXUS 2026 · /expo · read-only{rows.length >= FEEDBACK_ADMIN_LIMIT ? ` · newest ${FEEDBACK_ADMIN_LIMIT} shown` : ""}</p>
      </div>
      <FeedbackFilterBar filter={filter} today={today} />
      <p className="text-sm font-medium" data-feedback-showing="">
        {showingLine(filter, s.total)}
        {filter.ignored && <span className="text-slate-600"> · an invalid filter in the address was ignored</span>}
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <section className="rounded-xl border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-600">Responses</h2>
          <p className="text-2xl font-semibold" data-feedback-total="">{s.total}</p>
          <p className="text-sm text-slate-600">Average rating: <b data-feedback-average="">{s.averageRating ?? "—"}</b> / 5</p>
        </section>
        <section className="rounded-xl border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-600">By role</h2>
          <ul className="text-sm">
            {s.byRole.map((r) => (
              <li key={r.key} className="flex justify-between"><span>{label(F.roles, r.key)}</span><b>{r.count}</b></li>
            ))}
          </ul>
        </section>
        <section className="rounded-xl border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-600">Impressed most by</h2>
          <ul className="text-sm">
            {s.byLiked.map((r) => (
              <li key={r.key} className="flex justify-between"><span>{r.key === "NONE" ? "Not chosen" : label(F.liked, r.key)}</span><b>{r.count}</b></li>
            ))}
          </ul>
        </section>
      </div>
      {rows.length === 0 ? (
        <p className="text-slate-600">{filter.from || filter.source !== "all" ? "No feedback matches this filter." : "No feedback yet."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-slate-600">
              <tr><th className="p-2">Date</th><th className="p-2">Role</th><th className="p-2">Rating</th><th className="p-2">Liked</th><th className="p-2">Would use</th><th className="p-2">Comment</th><th className="p-2">Ref</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-slate-200 align-top">
                  <td className="whitespace-nowrap p-2">{when(r.created_at)}</td>
                  <td className="p-2">{label(F.roles, r.visitor_role)}</td>
                  <td className="p-2">{r.rating}</td>
                  <td className="p-2">{label(F.liked, r.liked)}</td>
                  <td className="p-2">{label(F.use, r.would_use)}</td>
                  <td className="max-w-md whitespace-pre-wrap break-words p-2">{r.comment ?? "—"}</td>
                  <td className="p-2">{r.ref ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
