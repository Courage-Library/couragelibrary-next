import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

/**
 * PASSAGE-GROUPS P2a stopgap (owner 29 Dec 2026, until P2b): which of these questions belong to a reading / cloze set.
 * Until P2b widens the answer check, Memory Lock and the mistake drill cannot serve a set question, so:
 *   - Memory Lock leaves it out of the due counts and the session (lib/memory-lock/server.ts);
 *   - the Mistake Vault shows no "Drill" for it (the passage stays readable in the vault).
 * Ids only: no text, no passage, no version id leaves this function. Read with the service role, because a student
 * session cannot read question_versions (146). Callers pass only the student's own vault question ids.
 * A failed read returns an empty set: the screens then behave exactly as before this stopgap (never an error page).
 * Server code only (no "server-only" import so offline gates can load it; never imported by a client component).
 * Gate: scripts/test_passage_groups_p2a_stopgap.cjs (PASSAGE-GROUPS-P2A-STOPGAP).
 */
export async function passageSetQuestionIds(questionIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(questionIds.filter(Boolean))];
  const out = new Set<string>();
  if (ids.length === 0) return out;
  const sb = createAdminServerSupabaseClient();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from("question_versions").select("question_id").in("question_id", ids.slice(i, i + 200)).not("passage_version_id", "is", null);
    if (error) {
      console.warn(`[passage-set-ids] read failed: ${error.code || "unknown"}`);
      continue;
    }
    for (const r of data ?? []) out.add(r.question_id);
  }
  return out;
}
