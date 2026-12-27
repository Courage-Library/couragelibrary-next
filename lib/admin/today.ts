import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { computeReviewStats, REVIEW_ACTIONS, type ReviewStats } from "./review-stats-core";

/**
 * Courage Studio shared admin helpers (the header name, audit wording, the Focus review badge, the reviewer's own stats).
 * ADMIN-UX-15: the Today v2 read model that lived here was replaced by the Dashboard (lib/admin/dashboard.ts).
 */

const DAY = 86400e3;

function logRead(card: string, code: string | undefined) {
  reportWriteFailure({ fn: "AdminTodayV2", table: card, op: "select", code: code ?? null, ids: { card } });
}

type CountQuery = PromiseLike<{ count: number | null; error: { code?: string } | null }>;
async function count(card: string, q: CountQuery): Promise<number | null> {
  const { count: n, error } = await q;
  if (error) {
    logRead(card, error.code);
    return null;
  }
  return n ?? 0;
}

/** The header's first name (own profile; null when unreadable — the header then shows the role only). Never throws. */
export async function getAdminFirstName(userId: string): Promise<string | null> {
  try {
    const { data } = await createAdminServerSupabaseClient().from("user_profiles").select("full_name").eq("id", userId).maybeSingle();
    return String(data?.full_name ?? "").trim().split(/\s+/)[0] || null;
  } catch {
    return null;
  }
}

const ACTION_WORDS: Record<string, string> = {
  QF_BULK_APPROVED_SEEN: "Questions approved together (all opened first)", // REVIEW-STUDENT-FIXPACK F16 c
  QF_BULK_PUBLISH: "Questions published together", // REVIEW-STUDENT-FIXPACK F16 d
  SYLLABUS_DRAFT_IMPORT: "Syllabus draft imported",
  SYLLABUS_DRAFT_CREATE: "Syllabus draft created",
  SYLLABUS_PUBLISH: "Syllabus version published",
  SYLLABUS_ARCHIVE: "Syllabus version archived",
  SYLLABUS_NODE_UPSERT: "Syllabus unit saved",
  SYLLABUS_MAPPINGS_SET: "Syllabus topics mapped",
  QF_IMPORT_DRAFTS: "Questions imported as drafts",
  QF_CREATE_MANUAL_DRAFT: "Question draft written",
  QF_TRANSITION_IN_REVIEW: "Question sent to review",
  QF_TRANSITION_APPROVED: "Question approved",
  QF_TRANSITION_REJECTED: "Question rejected",
  QF_TRANSITION_CHANGES_REQUESTED: "Changes requested on a question",
  QF_PUBLISH: "Question published",
  QF_SELF_APPROVED_PUBLISH: "Question approved and published by the same admin",
  QUESTION_ARCHIVE: "Question archived",
  QUESTION_TIME_SENSITIVE_ON: "Question marked time-sensitive",
  QUESTION_TIME_SENSITIVE_OFF: "Question no longer time-sensitive",
  TAXONOMY_NODE_CREATE: "Topic created",
  TAXONOMY_NODE_RENAME: "Topic renamed",
  LEARNING_DOCUMENT_CREATE: "Lesson created",
};

/** Human wording for an audit action code (codes only — never values / e-mails). */
export function humanAction(code: string): string {
  if (ACTION_WORDS[code]) return ACTION_WORDS[code];
  const s = code.replace(/^QF_TRANSITION_/, "QUESTION_").replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The Focus review sidebar badge: questions waiting in review (null when unreadable → no badge). Runs in the admin
 *  layout, so it never throws: a failure here must not take the whole admin shell down. */
export async function getFocusQueueCount(): Promise<number | null> {
  try {
    const sb = createAdminServerSupabaseClient();
    return await count("question_versions", sb.from("question_versions").select("id", { count: "exact", head: true }).eq("lifecycle_status", "IN_REVIEW"));
  } catch {
    logRead("question_versions.badge", undefined);
    return null;
  }
}

/** The reviewer's own review stats today (focus review "n of goal"); null when the audit log is unreadable. */
export async function getMyReviewStats(userId: string, goal: number): Promise<ReviewStats | null> {
  const sb = createAdminServerSupabaseClient();
  const since60 = new Date(Date.now() - 60 * DAY).toISOString();
  // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): every review in pages of 1,000 (a `.limit(5000)` is still cut at 1,000
  // by the Data API; 1,071 reviews by one admin in 60 days on 27 Dec). A failed or cut-short read → null (unreadable).
  const { data, error, truncated } = await pageAll((from, to) =>
    sb.from("admin_audit_logs").select("created_at").eq("actor_id", userId).in("action_type", [...REVIEW_ACTIONS]).gte("created_at", since60).order("id").range(from, to),
  );
  if (error || truncated) {
    logRead("admin_audit_logs.reviews", truncated ? "CUT_SHORT" : (error as { code?: string } | null)?.code);
    return null;
  }
  return computeReviewStats((data ?? []).map((r) => r.created_at), goal);
}
