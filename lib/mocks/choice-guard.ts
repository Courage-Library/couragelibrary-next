import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { choiceGroupsUnreadable, choiceGroupsUnsupported, type ChoiceUnsupported, type ChoiceUnsupportedFeature } from "@/lib/mocks/choice";

/**
 * SECTION-CHOICE-GROUP (B-add-2) — the ONE check of the live-test and adaptive paths (they do not support "choose one"
 * sections yet; docs/ops/BACKLOG.md CHOICE-GROUP-LIVE-ADAPTIVE). Reads with the ADMIN client — never the caller's: the
 * adaptive start runs with the student's session, which cannot read mock_tests (146 revoke) — the mock's built sections,
 * the mock's pattern (via its template) and an explicit pattern; any choice group → CHOICE_GROUP_UNSUPPORTED (the rule:
 * choiceGroupsUnsupported in lib/mocks/choice.ts). Any read error or throw → refused (fail closed). null = supported.
 */
export async function refuseChoiceGroups(feature: ChoiceUnsupportedFeature, target: { mockTestId?: string | null; patternId?: string | null }): Promise<ChoiceUnsupported | null> {
  const rows: Array<{ choice_group?: string | null }> = [];
  const patterns = new Set<string>();
  if (target.patternId) patterns.add(target.patternId);
  try {
    const sb = createAdminServerSupabaseClient();
    if (target.mockTestId) {
      const ms = await sb.from("mock_sections").select("choice_group").eq("mock_test_id", target.mockTestId);
      if (ms.error) return choiceGroupsUnreadable(feature);
      rows.push(...(ms.data ?? []));
      const mt = await sb.from("mock_tests").select("template_id").eq("id", target.mockTestId);
      if (mt.error) return choiceGroupsUnreadable(feature);
      for (const m of mt.data ?? []) {
        if (!m.template_id) continue;
        const tp = await sb.from("mock_templates").select("pattern_id").eq("id", m.template_id);
        if (tp.error) return choiceGroupsUnreadable(feature);
        for (const t of tp.data ?? []) if (t.pattern_id) patterns.add(t.pattern_id);
      }
    }
    for (const p of patterns) {
      const ps = await sb.from("pattern_sections").select("choice_group").eq("pattern_id", p);
      if (ps.error) return choiceGroupsUnreadable(feature);
      rows.push(...(ps.data ?? []));
    }
  } catch {
    return choiceGroupsUnreadable(feature);
  }
  return choiceGroupsUnsupported(feature, rows);
}
