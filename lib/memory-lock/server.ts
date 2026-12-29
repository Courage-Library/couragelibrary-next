import "server-only";

/**
 * F5 Memory Lock reads — the caller's own RLS session only (vault: owner SELECT; onboarding: own row). The schedule
 * lives on the canonical item store public.user_mistake_vault (migration 095); nothing here writes.
 */
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { nodesByIds } from "@/lib/taxonomy/hidden-node-names.server";
import { passageSetQuestionIds } from "@/lib/questions/passage-set-ids.server";
import { buildQueue, istDay, lockMeter, queueCap, upcoming7, type MlState, type QueueGroup } from "./scheduler";

export type MemoryLockOverview = {
  today: string;
  cap: number;
  groups: QueueGroup[];
  total: number;
  dueTotal: number;
  meter: { locked: number; total: number; pct: number };
  upcoming: Array<{ day: string; count: number }>;
};

export async function loadMemoryLock(supabase: AppSupabaseClient, userId: string, now: Date = new Date()): Promise<MemoryLockOverview> {
  const today = istDay(now);
  const [{ data: rows }, { data: onboarding }] = await Promise.all([
    supabase.from("user_mistake_vault").select("question_id, topic_id, ml_state, ml_due_at, ml_lapses, questions(time_sensitive)").eq("user_id", userId).limit(5000),
    supabase.from("user_onboarding").select("daily_minutes").eq("user_id", userId).maybeSingle(),
  ]);
  const all = rows ?? [];
  // PASSAGE-GROUPS P2a stopgap (owner 29 Dec 2026, until P2b): a question of a reading / cloze set cannot be served here
  // yet, so it is never due either — out of the queue, the due count, the session and the forecast (its progress stays
  // in the meter, like a time-sensitive one)
  const setIds = await passageSetQuestionIds(all.map((r) => r.question_id));
  const items = all.filter((r) => !setIds.has(r.question_id));
  const topicIds = [...new Set(items.map((r) => r.topic_id).filter((t): t is string => Boolean(t)))];
  const { data: topics } = topicIds.length ? await supabase.from("canonical_taxonomy_nodes").select("id, name").in("id", topicIds) : { data: [] as Array<{ id: string; name: string }> };
  const names = new Map((topics ?? []).map((t) => [t.id, t.name]));
  // SECURITY-HARDENING 167: a QA fixture topic is hidden from the session read — its name comes from the server, for
  // exactly the student's own vault topics
  const hidden = topicIds.filter((id) => !names.has(id));
  if (hidden.length) for (const [id, n] of await nodesByIds(hidden)) names.set(id, n.name);
  const cap = queueCap(onboarding?.daily_minutes ?? null);
  // IMPORTER-POLISH-B: a time-sensitive question is never served, so it is never due either (its progress stays in the meter)
  const servable = items.filter((r) => (Array.isArray(r.questions) ? r.questions[0] : r.questions)?.time_sensitive !== true);
  const queue = buildQueue(
    servable.map((r) => ({ questionId: r.question_id, topicId: r.topic_id, topicName: r.topic_id ? names.get(r.topic_id) ?? null : null, dueOn: istDay(r.ml_due_at), lapses: r.ml_lapses })),
    today,
    cap,
  );
  return {
    today,
    cap,
    ...queue,
    meter: lockMeter(all.map((r) => r.ml_state as MlState)),
    upcoming: upcoming7(servable.map((r) => istDay(r.ml_due_at)), today),
  };
}

/**
 * SECURITY-HARDENING 167 (owner decisions 1 + 2, answers 1 + 2): the ids of a Memory Lock queue whose text may be
 * served — a student-visible question (its exam active, its topic not a QA fixture) that this user has ENCOUNTERED (an
 * own practice answer, or the question is in a mock of an own SUBMITTED attempt — answered or skipped). fn_memory_lock_servable_ids (migration 167, INVOKER, service_role only)
 * holds the rule the answer RPC applies; userId is the server session's own user. Order kept. Fails CLOSED (an error →
 * nothing served): the page then shows "nothing due" instead of text the RPC would refuse to check.
 */
export async function memoryLockServableIds(userId: string, ids: string[]): Promise<string[]> {
  if (!userId || ids.length === 0) return [];
  const { data, error } = await createAdminServerSupabaseClient().rpc("fn_memory_lock_servable_ids", { p_uid: userId, p_question_ids: ids });
  if (error || !Array.isArray(data)) return [];
  const ok = new Set(data.map(String));
  return ids.filter((id) => ok.has(id));
}
