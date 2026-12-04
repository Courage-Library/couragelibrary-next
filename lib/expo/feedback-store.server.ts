import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { quarantinedClient } from "@/lib/supabase/quarantine";
import type { FeedbackRow, FeedbackStore } from "@/lib/expo/feedback";

/**
 * FEEDBACK-1: the ONLY reader / writer of public.visitor_feedback (migration 155), through the service-role client.
 * Quarantined client TYPES-1:C-FEEDBACK-1 until 155 is applied and `npm run db:types` adds the table to the generated
 * types (then this file switches to the typed client and the register entry is removed). Errors carry the Postgres code
 * only — never row data.
 */
const TAG = "TYPES-1:C-FEEDBACK-1" as const;
const db = () => quarantinedClient(createAdminServerSupabaseClient(), TAG);

const fail = (code: unknown) => Object.assign(new Error("visitor_feedback"), { code: typeof code === "string" && /^[A-Z0-9_]{1,24}$/.test(code) ? code : "DB" });

export function feedbackStore(): FeedbackStore {
  const client = db();
  return {
    async count(column, value, sinceIso) {
      const { count, error } = await client.from("visitor_feedback").select("id", { count: "exact", head: true }).eq(column, value).gte("created_at", sinceIso);
      if (error) throw fail(error.code);
      return Number(count ?? 0);
    },
    async insert(row: FeedbackRow) {
      const { error } = await client.from("visitor_feedback").insert(row);
      if (error) throw fail(error.code);
    },
  };
}

export interface FeedbackListRow {
  created_at: string;
  visitor_role: string;
  rating: number;
  liked: string | null;
  would_use: string;
  comment: string | null;
  ref: string | null;
}

export const FEEDBACK_ADMIN_LIMIT = 1000;

/** admin read (newest first, bounded): only the columns the page shows — never hashes, ids or user ids */
export async function listFeedback(): Promise<FeedbackListRow[] | null> {
  const { data, error } = await db()
    .from("visitor_feedback")
    .select("created_at, visitor_role, rating, liked, would_use, comment, ref")
    .order("created_at", { ascending: false })
    .limit(FEEDBACK_ADMIN_LIMIT);
  if (error) return null;
  return (data ?? []) as FeedbackListRow[];
}
