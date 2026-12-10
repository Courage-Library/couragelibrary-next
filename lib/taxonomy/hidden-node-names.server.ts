import "server-only";

/**
 * SECURITY-HARDENING 167 (owner decision 5, 2026-12-10): anon and signed-in students no longer read INTERNAL taxonomy
 * nodes (canonical_taxonomy_nodes / topics policies: AND is_internal = false). Internal "<Subject> General Topics"
 * catch-alls still hold mapped questions, so a student's OWN rows (Mistake Vault, Memory Lock) can point at one, and
 * the student must still see its NAME. This is the narrow path: the server reads, with the service role, only the
 * id / name / slug / subject of exactly the node ids found in the student's own rows (already read under RLS), and
 * fills the embeds the policy now leaves empty. Nothing else of an internal node is exposed.
 */
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

export type HiddenNode = { id: string; name: string; slug: string; subject_id: string | null; subjects: { id: string; name: string } | null };

/** id → node (name, slug, subject) for the given ids, read on the server; at most 500 ids */
export async function nodesByIds(ids: Iterable<string | null | undefined>): Promise<Map<string, HiddenNode>> {
  const want = [...new Set([...ids].filter((x): x is string => typeof x === "string" && x.length > 0))].slice(0, 500);
  const out = new Map<string, HiddenNode>();
  if (want.length === 0) return out;
  const admin = createAdminServerSupabaseClient();
  const { data } = await admin.from("canonical_taxonomy_nodes").select("id, name, slug, root_subject_id").in("id", want);
  const rows = data ?? [];
  const subjectIds = [...new Set(rows.map((r) => r.root_subject_id).filter((x): x is string => Boolean(x)))];
  const { data: subjects } = subjectIds.length ? await admin.from("canonical_taxonomy_nodes").select("id, name").in("id", subjectIds) : { data: [] as Array<{ id: string; name: string }> };
  const subjectOf = new Map((subjects ?? []).map((s) => [s.id, { id: s.id, name: s.name }]));
  for (const r of rows) out.set(r.id, { id: r.id, name: r.name, slug: r.slug, subject_id: r.root_subject_id ?? null, subjects: r.root_subject_id ? subjectOf.get(r.root_subject_id) ?? null : null });
  return out;
}

/**
 * Fills `row[embedKey]` (default "topics") where the session read returned no node although the row has a topic id
 * (the node is internal and now hidden by the policy). Mutates and returns the same rows.
 */
export async function fillHiddenTopics<R extends object>(rows: R[], topicIdOf: (row: R) => string | null | undefined, embedKey = "topics"): Promise<R[]> {
  const missing = rows.filter((r) => {
    const embed = (r as Record<string, unknown>)[embedKey];
    return Boolean(topicIdOf(r)) && (embed === null || embed === undefined || (Array.isArray(embed) && embed.length === 0));
  });
  if (missing.length === 0) return rows;
  const nodes = await nodesByIds(missing.map(topicIdOf));
  for (const r of missing) {
    const n = nodes.get(String(topicIdOf(r)));
    if (n) (r as Record<string, unknown>)[embedKey] = n;
  }
  return rows;
}
