import "server-only";

import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { TOPIC_MASTERY_RULES_KEY, rulesInForce, type RulesSource, type TopicMasteryRules } from "@/lib/mastery/rules";

/**
 * TOPIC-MASTERY-1b — what the Settings page shows for the Topic mastery rules: the rules in force (the row when it is
 * enabled and valid, exactly as fn_topic_status decides, else the defaults), the row's updated_at (the editor's
 * optimistic check) and when it last changed. Service role, called only after the page's admin guard. Never an address:
 * the last change shows a date only.
 */
export type TopicMasterySettingsView =
  | { ok: true; rules: TopicMasteryRules; source: RulesSource; rowExists: boolean; rowEnabled: boolean; updatedAt: string | null; lastChangedAt: string | null }
  | { ok: false };

export async function getTopicMasterySettings(): Promise<TopicMasterySettingsView> {
  try {
    const db = createAdminServerSupabaseClient();
    const [cur, last] = await Promise.all([
      db.from("premium_system_configs").select("config_value, is_enabled, updated_at").eq("config_key", TOPIC_MASTERY_RULES_KEY).maybeSingle(),
      db
        .from("admin_audit_logs")
        .select("created_at")
        .eq("target_id", TOPIC_MASTERY_RULES_KEY)
        .in("action_type", ["TOPIC_MASTERY_RULES_UPDATE", "TOPIC_MASTERY_RULES_DEFAULTS"])
        .order("created_at", { ascending: false })
        .limit(1),
    ]);
    if (cur.error) return { ok: false }; // the editor then shows an error, never the defaults as if they were read
    const row = (cur.data ?? null) as { config_value: unknown; is_enabled: boolean; updated_at: string } | null;
    const inForce = rulesInForce(row);
    const lastAt = !last.error && Array.isArray(last.data) && typeof last.data[0]?.created_at === "string" ? last.data[0].created_at : null;
    return { ok: true, ...inForce, rowExists: !!row, rowEnabled: !!row?.is_enabled, updatedAt: row?.updated_at ?? null, lastChangedAt: lastAt };
  } catch {
    return { ok: false };
  }
}
