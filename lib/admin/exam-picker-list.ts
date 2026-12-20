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
  // RBAC-RB: + knowledge.edit / knowledge.review (the Knowledge pages call this too; with custom roles a knowledge-only
  // role would get the empty map and see QA exams ungrouped). Read-only meta; the presets hold one of the keys either way.
  const auth = await guardAdminAction({ permission: ["mocks.edit", "questions.add", "live_tests.manage", "exams.edit", "lessons.edit", "knowledge.edit", "knowledge.review"] });
  if (!auth.ok) return new Map();
  // NEVER-THROW: any failure (a throwing client, a bad row) is the empty map. Both reads start as promises, so a sync
  // throw while building one query cannot leave the other one's rejection unhandled (that crashed the SEC1C live gate).
  try {
    const c = createAdminServerSupabaseClient();
    const [exams, categories] = await Promise.all([
      pageAll<{ id: string; slug: string; is_active: boolean; category_id: string | null }>(async (from, to) => c.from("exams").select("id, slug, is_active, category_id").order("id").range(from, to)),
      (async () => c.from("exam_categories").select("id, name, display_order, is_internal"))(),
    ]);
    if (exams.error || exams.truncated || categories.error) {
      logPickerFailure(exams.error ?? categories.error ?? new Error("exams read truncated"));
      return new Map();
    }
    return buildMeta(exams.data, categories.data ?? []);
  } catch (err) {
    logPickerFailure(err);
    return new Map();
  }
}

/** Server log only, so an empty picker never hides a real database failure. The error message alone: no request data, no ids, no secrets. */
function logPickerFailure(err: unknown): void {
  const message = err && typeof (err as { message?: unknown }).message === "string" ? (err as { message: string }).message : "unknown error";
  console.error(`[loadPickerMeta] picker data unavailable, showing the list ungrouped: ${message.slice(0, 200)}`);
}

function buildMeta(
  exams: Array<{ id: string; slug: string; is_active: boolean; category_id: string | null }>,
  categories: Array<{ id: unknown; name: unknown; display_order: unknown; is_internal: unknown }>,
): Map<string, PickerMeta> {
  const catOf = new Map(categories.map((x) => [x.id as string, x]));
  const out = new Map<string, PickerMeta>();
  for (const e of exams) {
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
