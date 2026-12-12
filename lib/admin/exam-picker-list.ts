import "server-only";

import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import type { PickerMeta } from "@/lib/admin/exam-picker-core";

/**
 * ADMIN-UX-5 (owner decision 137, "exam picker everywhere"): the facts the shared exam picker groups by — each exam's
 * slug, its category (name + display order) and whether that category is internal (QA). READ ONLY: no insert / update /
 * delete / upsert / rpc. The page's own guard runs first; this checks the admin guard again (staff allowed, as on every
 * page that uses it) before the service-role client (draft exams are invisible to the session client). It never decides
 * WHICH exams a page offers — the page keeps its own list and passes it through toPickerExams (lib/admin/exam-picker-core).
 * On any failure it returns an empty map: the picker then shows the page's list ungrouped and nothing is hidden wrongly,
 * because the page's list already went through that page's own filter.
 */
export async function loadPickerMeta(): Promise<Map<string, PickerMeta>> {
  const auth = await guardAdminAction({ allowStaff: true });
  if (!auth.ok) return new Map();
  const c = createAdminServerSupabaseClient();
  const [exams, categories] = await Promise.all([
    pageAll<{ id: string; slug: string; is_active: boolean; category_id: string | null }>((from, to) => c.from("exams").select("id, slug, is_active, category_id").order("id").range(from, to)),
    c.from("exam_categories").select("id, name, display_order, is_internal"),
  ]);
  if (exams.error || exams.truncated || categories.error) return new Map();
  const catOf = new Map((categories.data ?? []).map((x) => [x.id as string, x]));
  const out = new Map<string, PickerMeta>();
  for (const e of exams.data) {
    const cat = e.category_id ? catOf.get(e.category_id) : undefined;
    out.set(e.id, {
      slug: e.slug,
      isActive: e.is_active,
      categoryId: cat ? (cat.id as string) : null,
      categoryName: (cat?.name as string | undefined) ?? null,
      categoryOrder: (cat?.display_order as number | undefined) ?? 0,
      isInternal: Boolean(cat?.is_internal),
    });
  }
  return out;
}
