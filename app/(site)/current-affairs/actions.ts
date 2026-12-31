"use server";

/**
 * CA-8.4 (owner D5, 31 Dec 2026): "Save to revise" on a story page shows ONLY after the signed-in student has answered
 * that story's question (an own practice answer, or a submitted mock — the Daily 10Q included). The story page is
 * cached for everyone (revalidate 60), so the page asks here from the browser; nothing per-student is cached.
 * The rule is the existing Memory Lock one (memoryLockServableIds → fn_memory_lock_servable_ids: visible + encountered,
 * for the session's own user); the save itself is the existing addToMemoryLockAction → fn_memory_lock_add (UNCHANGED).
 * Fails CLOSED: any failed read → no button.
 */
import { createAdminServerSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { memoryLockServableIds } from "@/lib/memory-lock/server";
import { isQuestionFresh, istToday } from "@/lib/current-affairs/ca-question-freshness";

const SLUG_RX = /^[a-z0-9][a-z0-9-]{0,199}$/;

export async function caSaveToReviseAction(input: { slug: string }): Promise<{ questionId: string } | null> {
  if (!isMemoryLockEnabled() || !SLUG_RX.test(String(input?.slug))) return null;
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state !== "user") return null;
  const uid = (session.user as { id?: string } | null)?.id;
  if (!uid) return null;

  const admin = createAdminServerSupabaseClient();
  const { data: article, error } = await admin
    .from("current_affairs_articles")
    .select("id")
    .eq("slug", input.slug)
    .eq("status", "PUBLISHED")
    .not("published_version_id", "is", null)
    .maybeSingle();
  if (error || !article) return null;
  const { data: maps, error: mErr } = await admin.from("current_affairs_question_mappings").select("question_id, display_order").eq("article_id", article.id).order("display_order").limit(20);
  if (mErr || !maps || maps.length === 0) return null;
  const ids = maps.map((m) => m.question_id);
  // published AND fresh (a time-sensitive question leaves once its stale_after (IST) is reached — migration 196's rule)
  const { data: qs, error: qErr } = await admin.from("questions").select("id, time_sensitive, stale_after").in("id", ids).eq("status", "published");
  if (qErr || !qs) return null;
  const today = istToday();
  const published = new Set(qs.filter((q) => isQuestionFresh(q, today)).map((q) => q.id));
  const ok = await memoryLockServableIds(uid, ids.filter((id) => published.has(id)));
  return ok.length ? { questionId: ok[0] } : null;
}
