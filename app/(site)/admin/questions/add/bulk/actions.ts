"use server";

/**
 * BULK-IMPORTER-2 (decision 157) — the bulk importer page's READ-ONLY server actions. Admin + staff (staff prepare and
 * check; only an admin imports — that rule lives in the unchanged importBulkQuestionsAction). Guard first, then a
 * service-role read from lib/admin/bulk-import-reads.ts (selects only — gate BULK-IMPORTER-2 B-03). Nothing here writes,
 * revalidates or calls an RPC; the actor is the signed-in user, never an argument.
 */
import { guardAdminAction, sanitizeActionResult } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { UUID_RE, loadImportBatchIds, loadRecentImports, loadSubjectVocab } from "@/lib/admin/bulk-import-reads";

/** a section's topics + subtopics (with keywords) — topic ✓ / ✗, Pick and the suggested subtopic */
export async function bulkSubjectVocabAction(subjectId: string) {
  const __auth = await guardAdminAction({ permission: "questions.add" });
  if (!__auth.ok) return __auth;
  const id = String(subjectId ?? "");
  if (!UUID_RE.test(id)) return { success: false as const, error: "Choose the section again." };
  const data = await loadSubjectVocab(createAdminServerSupabaseClient(), id);
  return sanitizeActionResult("bulkSubjectVocabAction", data ? { success: true as const, data } : { success: false as const, error: "The topics could not be read." });
}

/** the batches of the import the signed-in person just ran (CSV imports they created since `sinceIso`, ≤ 1 day back) */
export async function bulkImportBatchIdsAction(sinceIso: string) {
  const __auth = await guardAdminAction({ permission: "questions.add" });
  if (!__auth.ok) return __auth;
  const since = Date.parse(String(sinceIso ?? ""));
  if (!Number.isFinite(since) || since < Date.now() - 24 * 3600_000 || since > Date.now() + 60_000) return { success: false as const, error: "Unknown import time." };
  const ids = await loadImportBatchIds(createAdminServerSupabaseClient(), __auth.userId, new Date(since).toISOString());
  return sanitizeActionResult("bulkImportBatchIdsAction", ids ? { success: true as const, data: ids } : { success: false as const, error: "The import could not be read." });
}

/** recent imports (everyone's; "mine" decided on the server) */
export async function bulkRecentImportsAction() {
  const __auth = await guardAdminAction({ permission: "questions.add" });
  if (!__auth.ok) return __auth;
  const data = await loadRecentImports(createAdminServerSupabaseClient(), __auth.userId);
  return sanitizeActionResult("bulkRecentImportsAction", data ? { success: true as const, data } : { success: false as const, error: "Recent imports could not be read." });
}
