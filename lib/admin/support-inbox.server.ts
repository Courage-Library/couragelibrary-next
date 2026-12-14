import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { isSupportTicketsEnabled } from "@/lib/support/tickets";
import { WAITING_STATUSES, type WaitingCounts } from "./support-inbox";

/**
 * ADMIN-UX-13 (#150): the waiting counts of Reports & support (head counts, service role, server-only). Called by the
 * inbox pages after their guard. Question reports are admin-only, so a staff viewer gets reports: null (never the
 * number). ADMIN-UX-16 can use the same function for the sidebar badge / section tabs. A failed count is null ("—").
 */
export interface FlagInboxItem {
  id: string;
  status: string;
  reason: string;
  details: string | null;
  createdAt: string;
  targetType: "THREAD" | "MESSAGE";
  targetId: string;
  /** flags on the same post (any status) */
  flagCount: number;
  threadId: string | null;
  threadTitle: string;
  threadLocked: boolean;
  /** the flagged post (a message, or the thread's first message) */
  post: { text: string; author: string; createdAt: string | null; removed: boolean } | null;
  /** the message it replied to, when there is one */
  before: { text: string; author: string } | null;
}

/**
 * ADMIN-UX-13 (#150): the community flags with each post in context — one read per table (flags, messages, threads,
 * first messages, author names), never one per flag. Service role, after the page guard (staff + admin, unchanged).
 * Read-only; the decision stays resolveCommunityFlagAction.
 */
export async function loadFlagInbox(): Promise<FlagInboxItem[] | null> {
  const sb = createAdminServerSupabaseClient();
  const fail = (table: string, code: string | undefined) => {
    reportWriteFailure({ fn: "loadFlagInbox", table, op: "select", code: code ?? null, ids: { table } });
    return null;
  };
  const { data: flags, error } = await sb
    .from("discussion_moderation_flags")
    .select("id, reason, details, status, created_at, target_type, target_id")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) return fail("discussion_moderation_flags", error.code);
  const rows = flags ?? [];
  const msgIds = [...new Set(rows.filter((f) => f.target_type === "MESSAGE").map((f) => f.target_id))];
  const { data: msgs, error: mErr } = msgIds.length
    ? await sb.from("discussion_messages").select("id, thread_id, author_id, parent_message_id, content_markdown, is_deleted, created_at").in("id", msgIds)
    : { data: [], error: null };
  if (mErr) return fail("discussion_messages", mErr.code);
  const parentIds = [...new Set((msgs ?? []).map((m) => m.parent_message_id).filter((x): x is string => Boolean(x)))];
  const threadIds = [...new Set([...rows.filter((f) => f.target_type === "THREAD").map((f) => f.target_id), ...(msgs ?? []).map((m) => m.thread_id)])];
  const firstFor = rows.filter((f) => f.target_type === "THREAD").map((f) => f.target_id);
  const [parents, threads, firsts] = await Promise.all([
    parentIds.length ? sb.from("discussion_messages").select("id, author_id, content_markdown, is_deleted").in("id", parentIds) : Promise.resolve({ data: [], error: null }),
    threadIds.length ? sb.from("discussion_threads").select("id, title, status, author_id, created_at").in("id", threadIds) : Promise.resolve({ data: [], error: null }),
    firstFor.length
      ? sb.from("discussion_messages").select("id, thread_id, author_id, content_markdown, is_deleted, created_at").in("thread_id", firstFor).is("parent_message_id", null).order("created_at", { ascending: true }).limit(1000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const [t, r] of [["discussion_messages", parents], ["discussion_threads", threads], ["discussion_messages", firsts]] as const) if (r.error) return fail(t, r.error.code ?? undefined);
  const authorIds = [
    ...new Set(
      [...(msgs ?? []), ...(parents.data ?? []), ...(threads.data ?? []), ...(firsts.data ?? [])].map((x) => x.author_id).filter((x): x is string => Boolean(x)),
    ),
  ];
  const { data: profiles } = authorIds.length ? await sb.from("user_profiles").select("id, full_name").in("id", authorIds.slice(0, 500)) : { data: [] };
  const name = (id: string | null) => (id ? (profiles ?? []).find((p) => p.id === id)?.full_name || "A student" : "A student");
  const msgById = new Map((msgs ?? []).map((m) => [m.id, m]));
  const parentById = new Map((parents.data ?? []).map((m) => [m.id, m]));
  const threadById = new Map((threads.data ?? []).map((t) => [t.id, t]));
  const firstByThread = new Map<string, NonNullable<typeof firsts.data>[number]>();
  for (const m of firsts.data ?? []) if (!firstByThread.has(m.thread_id)) firstByThread.set(m.thread_id, m);
  const perTarget = new Map<string, number>();
  for (const f of rows) perTarget.set(`${f.target_type}:${f.target_id}`, (perTarget.get(`${f.target_type}:${f.target_id}`) ?? 0) + 1);

  return rows.map((f) => {
    const m = f.target_type === "MESSAGE" ? msgById.get(f.target_id) : undefined;
    const threadId = f.target_type === "THREAD" ? f.target_id : (m?.thread_id ?? null);
    const t = threadId ? threadById.get(threadId) : undefined;
    const first = f.target_type === "THREAD" ? firstByThread.get(f.target_id) : undefined;
    const p = m?.parent_message_id ? parentById.get(m.parent_message_id) : undefined;
    const post = m
      ? { text: m.content_markdown ?? "", author: name(m.author_id), createdAt: m.created_at, removed: Boolean(m.is_deleted) }
      : first
        ? { text: first.content_markdown ?? "", author: name(first.author_id ?? t?.author_id ?? null), createdAt: first.created_at, removed: Boolean(first.is_deleted) }
        : null;
    return {
      id: f.id,
      status: f.status,
      reason: f.reason,
      details: f.details ?? null,
      createdAt: f.created_at,
      targetType: f.target_type === "MESSAGE" ? "MESSAGE" : "THREAD",
      targetId: f.target_id,
      flagCount: perTarget.get(`${f.target_type}:${f.target_id}`) ?? 1,
      threadId,
      threadTitle: t?.title ?? "A deleted discussion",
      threadLocked: t?.status === "LOCKED",
      post,
      before: p ? { text: p.is_deleted ? "This message was removed." : (p.content_markdown ?? ""), author: name(p.author_id) } : null,
    };
  });
}

export async function loadWaitingCounts(isAdmin: boolean): Promise<WaitingCounts> {
  const sb = createAdminServerSupabaseClient();
  const head = { count: "exact" as const, head: true };
  const count = async (table: string, p: PromiseLike<{ count: number | null; error: { code?: string } | null }>) => {
    const { count: n, error } = await p;
    if (error) {
      reportWriteFailure({ fn: "loadWaitingCounts", table, op: "select", code: error.code ?? null, ids: { table } });
      return null;
    }
    return n ?? 0;
  };
  const [tickets, reports, flags] = await Promise.all([
    isSupportTicketsEnabled() ? count("support_tickets", sb.from("support_tickets").select("id", head).in("status", [...WAITING_STATUSES.tickets])) : Promise.resolve(null),
    isAdmin ? count("question_errata_reports", sb.from("question_errata_reports").select("id", head).in("status", [...WAITING_STATUSES.reports])) : Promise.resolve(null),
    count("discussion_moderation_flags", sb.from("discussion_moderation_flags").select("id", head).in("status", [...WAITING_STATUSES.flags])),
  ]);
  return { tickets, reports, flags };
}
