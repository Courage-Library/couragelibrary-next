import { LIKED, VISITOR_ROLES } from "@/lib/expo/feedback";

/** FEEDBACK-1 /admin/feedback: counts by role, by liked, average rating — pure (offline-tested) */
export interface FeedbackSummary {
  total: number;
  averageRating: number | null;
  byRole: Array<{ key: string; count: number }>;
  byLiked: Array<{ key: string; count: number }>;
}

export function summarizeFeedback(rows: ReadonlyArray<{ visitor_role: string; rating: number; liked: string | null }>): FeedbackSummary {
  const count = (keys: readonly string[], pick: (r: (typeof rows)[number]) => string | null) =>
    keys.map((key) => ({ key, count: rows.filter((r) => pick(r) === key).length }));
  const total = rows.length;
  const sum = rows.reduce((s, r) => s + Number(r.rating || 0), 0);
  return {
    total,
    averageRating: total ? Math.round((sum / total) * 10) / 10 : null,
    byRole: count(VISITOR_ROLES, (r) => r.visitor_role),
    byLiked: [...count(LIKED, (r) => r.liked), { key: "NONE", count: rows.filter((r) => !r.liked).length }],
  };
}
