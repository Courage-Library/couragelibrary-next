/**
 * ADMIN-SEC-1 KNOWLEDGE-APPROVE-FROM-STATE: the saved review checklist and the approval of an exam knowledge version.
 *
 * The server decides, never the browser: points are saved one by one (fn_exam_doc_review_check_set) and Approve is ONE
 * database transaction (fn_exam_doc_approve) that reads the SAVED points of the acting reviewer, checks document,
 * IN_REVIEW status and "latest version", sets APPROVED and writes the EXAM_KNOWLEDGE_APPROVE audit row. The actor
 * always comes from the caller (the action passes the session user); both functions run with the service role only.
 * Migration 171 (knowledge_approve_from_state); typed admin client (types/database.ts regenerated after 171).
 */
import { createAdminServerSupabaseClient } from '@/lib/supabase/server';
import { CHECKLIST_IDS } from '@/lib/admin/knowledge-view';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** plain-language text for each refusal the two functions raise (never the raw database message) */
export const KNOWLEDGE_REFUSALS: Record<string, string> = {
  KNOWLEDGE_APPROVE_BAD_INPUT: 'This guide could not be approved. Reload the page and try again.',
  KNOWLEDGE_APPROVE_NOT_FOUND: 'This guide version no longer exists.',
  KNOWLEDGE_APPROVE_WRONG_DOCUMENT: 'This version does not belong to the guide on screen. Reload the page.',
  KNOWLEDGE_APPROVE_NOT_IN_REVIEW: 'Only a guide in review can be approved. Reload the page to see its current state.',
  KNOWLEDGE_APPROVE_STALE: 'A newer version of this guide exists. Open the latest version.',
  KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE: 'All 10 review points must be checked and saved before approving.',
  KNOWLEDGE_CHECK_BAD_INPUT: 'The checklist could not be saved. Reload the page and try again.',
  KNOWLEDGE_CHECK_BAD_POINT: 'The checklist could not be saved. Reload the page and try again.',
  KNOWLEDGE_CHECK_BAD_BULK: '"Mark all 10" saves all 10 points at once only.',
  KNOWLEDGE_CHECK_NOT_FOUND: 'This guide version no longer exists.',
  KNOWLEDGE_CHECK_NOT_IN_REVIEW: 'The checklist can only be changed while the guide is in review.',
};

/** the refusal code inside a database error, or null (anything else is a generic failure) */
export function refusalCode(err: unknown): string | null {
  const msg = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
  const m = /\b(KNOWLEDGE_(?:APPROVE|CHECK)_[A-Z_]+)\b/.exec(msg);
  return m && KNOWLEDGE_REFUSALS[m[1]] ? m[1] : null;
}

const refusal = (err: unknown, fallback: string) => {
  const code = refusalCode(err);
  return code ? { success: false as const, error: KNOWLEDGE_REFUSALS[code], code } : { success: false as const, error: fallback };
};

type AdminClient = ReturnType<typeof createAdminServerSupabaseClient>;
const client = (c?: AdminClient): AdminClient => c ?? createAdminServerSupabaseClient();
/** a field of the jsonb object the functions return */
const field = (data: unknown, key: string): unknown =>
  data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>)[key] : undefined;

/** only the known point ids, each once */
export function cleanPointIds(ids: unknown): string[] | null {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > CHECKLIST_IDS.length) return null;
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !CHECKLIST_IDS.includes(id) || out.includes(id)) return null;
    out.push(id);
  }
  return out;
}

/** save (checked) or clear the actor's own points; viaBulk only for all 10 at once ("Mark all 10 as checked…") */
export async function saveReviewChecks(
  p: { versionId: string; actorId: string; pointIds: unknown; checked: boolean; viaBulk: boolean },
  supabase?: AdminClient,
): Promise<{ success: boolean; checked?: number; error?: string; code?: string }> {
  const ids = cleanPointIds(p.pointIds);
  if (!isUuid(p.versionId) || !isUuid(p.actorId) || !ids || typeof p.checked !== 'boolean') {
    return { success: false, error: KNOWLEDGE_REFUSALS.KNOWLEDGE_CHECK_BAD_INPUT, code: 'KNOWLEDGE_CHECK_BAD_INPUT' };
  }
  const viaBulk = p.viaBulk === true;
  if (viaBulk && (!p.checked || ids.length !== CHECKLIST_IDS.length)) {
    return { success: false, error: KNOWLEDGE_REFUSALS.KNOWLEDGE_CHECK_BAD_BULK, code: 'KNOWLEDGE_CHECK_BAD_BULK' };
  }
  const { data, error } = await client(supabase).rpc('fn_exam_doc_review_check_set', {
    p_version_id: p.versionId,
    p_actor_id: p.actorId,
    p_point_ids: ids,
    p_checked: p.checked,
    p_via_bulk: viaBulk,
  });
  if (error) return refusal(error, 'The checklist could not be saved.');
  return { success: true, checked: Number(field(data, 'checked') ?? 0) };
}

/** IN_REVIEW → APPROVED from the SAVED checklist, in one transaction with the audit row */
export async function approveFromSavedState(
  p: { versionId: string; documentId: string; actorId: string; actorEmail: string },
  supabase?: AdminClient,
): Promise<{ success: boolean; error?: string; code?: string; bulkConfirmed?: boolean }> {
  if (!isUuid(p.versionId) || !isUuid(p.documentId) || !isUuid(p.actorId)) {
    return { success: false, error: KNOWLEDGE_REFUSALS.KNOWLEDGE_APPROVE_BAD_INPUT, code: 'KNOWLEDGE_APPROVE_BAD_INPUT' };
  }
  const { data, error } = await client(supabase).rpc('fn_exam_doc_approve', {
    p_version_id: p.versionId,
    p_document_id: p.documentId,
    p_actor_id: p.actorId,
    p_actor_email: typeof p.actorEmail === 'string' ? p.actorEmail : '',
  });
  if (error) return refusal(error, 'The guide could not be approved.');
  if (field(data, 'approved') !== true) return { success: false, error: 'The guide could not be approved.' };
  return { success: true, bulkConfirmed: field(data, 'bulkConfirmed') === true };
}

/** the actor's saved points that still count (saved after the version's last change) — for showing the checklist */
export async function loadSavedReviewChecks(
  p: { versionId: string; actorId: string; sinceIso: string },
  supabase?: AdminClient,
): Promise<string[]> {
  if (!isUuid(p.versionId) || !isUuid(p.actorId)) return [];
  const { data, error } = await client(supabase)
    .from('exam_doc_review_checks')
    .select('point_id, checked_at')
    .eq('version_id', p.versionId)
    .eq('reviewer_id', p.actorId)
    .gte('checked_at', p.sinceIso);
  if (error || !Array.isArray(data)) return [];
  return CHECKLIST_IDS.filter((id) => data.some((r) => r.point_id === id));
}
