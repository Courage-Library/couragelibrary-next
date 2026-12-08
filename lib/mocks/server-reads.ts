import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

/**
 * PAY-1 B2b: clients lose direct reads of mock_tests (the revoke), so signed-in / staff pages read them on the SERVER —
 * with the visibility a listing had under RLS: published and NOT dynamic (a user's own dynamic mocks are never listed).
 * The other tables (mock_templates / exams / exam_patterns) are still read through the caller's session client, so
 * their own RLS is unchanged; the results come back in the shape the old PostgREST embeds returned. Public loaders
 * (landing, exam page, CA) do NOT use this: they call the narrow public functions of migration 145.
 * One fixed, light column set (listing figures only — no content columns).
 */
const MOCK_COLS = "id, template_id, title, slug, duration_minutes, total_questions, total_marks, is_free, status, published_at, created_at" as const;

async function publishedStaticMocks(templateIds?: string[]) {
  let q = createAdminServerSupabaseClient().from("mock_tests").select(MOCK_COLS).eq("is_dynamic", false).eq("status", "published");
  if (templateIds) q = q.in("template_id", templateIds);
  return q.order("created_at", { ascending: false });
}
export type ListedMock = Omit<NonNullable<Awaited<ReturnType<typeof publishedStaticMocks>>["data"]>[number], "template_id">;

/**
 * MOCK-MEDIUM (163): the medium of mocks a page ALREADY lists (ids from the narrow public list, fn_public_exam_mocks) —
 * the same visibility (published, non-dynamic), one column (a language code). Never widens what a page shows: an id that
 * is not published / static returns no row. Never throws: a failed read → [] (every mock shown without a medium).
 */
export async function publishedMockMedia(ids: string[]): Promise<Array<{ id: string; medium: string | null }>> {
  const want = [...new Set(ids.filter(Boolean))];
  if (!want.length) return [];
  try {
    const { data, error } = await createAdminServerSupabaseClient().from("mock_tests").select("id, medium").in("id", want).eq("is_dynamic", false).eq("status", "published");
    return error || !data ? [] : data.map((r) => ({ id: String(r.id), medium: r.medium ?? null }));
  } catch {
    return [];
  }
}

/** Published, non-dynamic mocks grouped by template_id (the old `mock_templates(…, mock_tests(…))` embed). */
export async function publishedStaticMocksByTemplate(templateIds: string[]): Promise<Map<string, ListedMock[]>> {
  const ids = [...new Set(templateIds.filter(Boolean))];
  const by = new Map<string, ListedMock[]>();
  if (!ids.length) return by;
  const { data } = await publishedStaticMocks(ids);
  for (const { template_id, ...rest } of data || []) by.set(template_id, [...(by.get(template_id) ?? []), rest]);
  return by;
}
