import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import type { FeedbackRow, FeedbackStore } from "@/lib/expo/feedback";
import type { FeedbackSource } from "@/lib/expo/feedback-filter";

/**
 * FEEDBACK-1: the ONLY reader / writer of public.visitor_feedback (migration 156), through the service-role client.
 * Typed admin client (156 applied 2026-12-04, types/database.ts regenerated; its TYPES-1 class-C quarantine is
 * removed). Errors carry the Postgres code only — never row data.
 */
const db = () => createAdminServerSupabaseClient();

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
  /** ADMIN-UX-13: the feedback source (visitor_feedback.source, an allow-listed value — not personal data) */
  source: string;
  visitor_role: string;
  rating: number;
  liked: string | null;
  would_use: string;
  comment: string | null;
  ref: string | null;
}

export const FEEDBACK_ADMIN_LIMIT = 1000;

/**
 * admin read (newest first, bounded): only the columns the page shows — never hashes, ids or user ids. Optional
 * FEEDBACK-FILTER window (UTC bounds of IST days, lib/expo/feedback-filter.ts) and source (ref) — read-only.
 */
export async function listFeedback(
  range: { gteIso: string; ltIso: string } | null = null,
  source: FeedbackSource = "all",
): Promise<FeedbackListRow[] | null> {
  let q = db()
    .from("visitor_feedback")
    .select("created_at, source, visitor_role, rating, liked, would_use, comment, ref")
    .order("created_at", { ascending: false })
    .limit(FEEDBACK_ADMIN_LIMIT);
  if (range) q = q.gte("created_at", range.gteIso).lt("created_at", range.ltIso);
  if (source === "ainexus" || source === "booth") q = q.eq("ref", source);
  else if (source === "other") q = q.or("ref.is.null,ref.not.in.(ainexus,booth)");
  const { data, error } = await q;
  if (error) return null;
  return (data ?? []) as FeedbackListRow[];
}
