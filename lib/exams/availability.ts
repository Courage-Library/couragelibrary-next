import "server-only";
import { unstable_cache } from "next/cache";
import { createPublicServerSupabaseClient } from "@/lib/supabase/server";

/**
 * UI-1 TODAY (owner D8, 1 Jan 2027; STUDENT-UI-AUDIT finding 7) — THE one answer to "is this exam live, does it have a
 * published mock, is Current Affairs live". No screen may offer a mock (or call one "free") when none is published.
 * Same public reads as the landing page (lib/landing/landing-page-data.ts): the cookie-free PUBLIC client, active exams,
 * fn_public_mock_counts (migration 145: published, static, active template, no QA fixture) and the published
 * current-affairs count. Cached 5 min under the tag "categories" (dropped on admin writes to categories / exams), its
 * own cache key. Fails CLOSED: a failed or malformed read → { ok: false } and every answer below is "no" (never a
 * guessed mock); a failure is not cached (the next request tries again).
 * Users: Today's plan (the Full mock item). Onboarding, /exams and the FAQ move here in their own lanes (backlog
 * EXAM-AVAILABILITY-MIGRATE).
 */
export type ExamAvailability =
  | { ok: true; liveExamIds: string[]; liveExamSlugs: string[]; publishedMocks: Record<string, number>; currentAffairsLive: boolean }
  | { ok: false };

const NONE: ExamAvailability = { ok: false };
const TIMEOUT_MS = 8000;

async function readOnce(): Promise<ExamAvailability | null> {
  const sb = createPublicServerSupabaseClient();
  const timed = <T,>(p: PromiseLike<T>): Promise<T | null> =>
    Promise.race([Promise.resolve(p), new Promise<null>((r) => setTimeout(() => r(null), TIMEOUT_MS))]).catch(() => null);
  const [exams, mocks, ca] = await Promise.all([
    timed(sb.from("exams").select("id, slug").eq("is_active", true)),
    timed(sb.rpc("fn_public_mock_counts")),
    timed(sb.from("current_affairs_articles").select("id", { count: "exact", head: true }).eq("status", "PUBLISHED")),
  ]);
  if (!exams || exams.error || !Array.isArray(exams.data)) return null;
  if (!mocks || mocks.error || !Array.isArray(mocks.data)) return null;
  const live = exams.data.filter((e): e is { id: string; slug: string } => typeof e?.id === "string" && typeof e?.slug === "string");
  const liveIds = new Set(live.map((e) => e.id));
  const publishedMocks: Record<string, number> = {};
  for (const r of mocks.data as unknown[]) {
    const row = r as { exam_id?: unknown; published_mocks?: unknown } | null;
    if (!row || typeof row.exam_id !== "string" || !liveIds.has(row.exam_id)) continue;
    const n = Number(row.published_mocks);
    if (Number.isInteger(n) && n > 0) publishedMocks[row.exam_id] = n;
  }
  return {
    ok: true,
    liveExamIds: live.map((e) => e.id),
    liveExamSlugs: live.map((e) => e.slug),
    publishedMocks,
    currentAffairsLive: !!ca && !ca.error && typeof ca.count === "number" && ca.count > 0,
  };
}

const readCached = unstable_cache(
  async (): Promise<ExamAvailability> => {
    const r = (await readOnce()) ?? (await readOnce());
    if (!r) throw new Error("availability read failed"); // not cached
    return r;
  },
  ["exam-availability", "v1"],
  { tags: ["categories"], revalidate: 300 },
);

export function loadExamAvailability(): Promise<ExamAvailability> {
  return readCached().catch(() => NONE);
}

/** published mocks of a live exam (0 when the exam is not live, has none, or the read failed) */
export function publishedMockCount(a: ExamAvailability, examId: string): number {
  return a.ok ? (a.publishedMocks[examId] ?? 0) : 0;
}

export function examHasPublishedMock(a: ExamAvailability, examId: string): boolean {
  return publishedMockCount(a, examId) > 0;
}

export function isExamLive(a: ExamAvailability, slug: string): boolean {
  return a.ok && a.liveExamSlugs.includes(slug);
}
