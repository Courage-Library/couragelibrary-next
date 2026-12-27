import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

/**
 * PASSAGE-GROUPS P2a (owner §9 answer 4) — live tests do not support passage sets yet: a live paper is frozen per question
 * and would serve a set's questions without their passage. Until they do (docs/ops/BACKLOG.md PASSAGE-SETS-LIVE), every
 * live-test entry point that refuses a choice group (create, freeze, start) also refuses a mock that holds a set question —
 * PASSAGE_SET_UNSUPPORTED. Reads with the ADMIN client; any read error or throw → refused (fail closed). null = supported.
 * Adaptive tests, battles and Daily 10Q draw through fn_qf_version_is_servable, which still refuses every set question
 * in P2a (the servable check opens in P2b).
 */
export const PASSAGE_SET_UNSUPPORTED = "PASSAGE_SET_UNSUPPORTED" as const;
export type PassageUnsupported = { code: typeof PASSAGE_SET_UNSUPPORTED; message: string };

/** pure: the refusal when the questions could not be read (fail closed) */
export function passageSetsUnreadable(): PassageUnsupported {
  return {
    code: PASSAGE_SET_UNSUPPORTED,
    message: "PASSAGE_SET_UNSUPPORTED: the live test could not check the mock for passage sets, so it was refused. Please try again.",
  };
}

/** pure: a refusal when any question version belongs to a passage set; else null */
export function passageSetsUnsupported(rows: ReadonlyArray<{ question_versions?: { passage_version_id?: string | null } | null } | null | undefined> | null | undefined): PassageUnsupported | null {
  if (!(rows ?? []).some((r) => Boolean(r?.question_versions?.passage_version_id))) return null;
  return {
    code: PASSAGE_SET_UNSUPPORTED,
    message: "PASSAGE_SET_UNSUPPORTED: live tests do not support passage sets yet. Use a mock without reading or cloze sets.",
  };
}

export async function refusePassageSets(target: { mockTestId?: string | null }): Promise<PassageUnsupported | null> {
  if (!target.mockTestId) return null;
  try {
    const sb = createAdminServerSupabaseClient();
    const r = await sb.from("mock_questions").select("question_versions(passage_version_id)").eq("mock_test_id", target.mockTestId);
    if (r.error) return passageSetsUnreadable();
    return passageSetsUnsupported(r.data ?? []);
  } catch {
    return passageSetsUnreadable();
  }
}
