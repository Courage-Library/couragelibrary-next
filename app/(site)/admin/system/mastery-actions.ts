"use server";

import { revalidatePath } from "next/cache";
import { actionFailure, guardAdminAction, type ActionFailure } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";
import { errorCode, reportWriteFailure } from "@/lib/ops/write-failure";
import { TOPIC_MASTERY_RULES_DOMAIN, TOPIC_MASTERY_RULES_KEY, rulesFromForm, rulesInForce, sameRules, validateRules, type RuleKey } from "@/lib/mastery/rules";

/**
 * TOPIC-MASTERY-1b — the Topic mastery rules editor's ONE write (Settings, /admin/system). Owner decisions 1 Jan 2027
 * (docs/ops/TOPIC_MASTERY_1B_STEP0.md §8):
 *
 * - D4: permission adaptive.configure (no new key: a key needs a migration).
 * - D5 (a): the audit row is written FIRST; when it cannot be written, nothing changes. If the save then fails (database
 *   error, or someone saved in between), a second audit row TOPIC_MASTERY_RULES_UPDATE_FAILED says so. A change is never
 *   unaudited.
 * - Optimistic check: the save carries the row's updated_at as the editor read it (null = no row yet); a row that has
 *   moved since is not overwritten.
 * - "Use defaults" turns the row off (is_enabled false); the row is never deleted.
 * - The rules are checked exactly as fn_topic_status checks them (lib/mastery/rules.ts), so a saved row is always used.
 * - D6 (a): nothing writes this row except this action, i.e. an admin saving in the editor.
 */

export type MasteryRulesResult =
  | { ok: true; success: true; changed: boolean; message: string }
  | (ActionFailure & { fieldErrors?: Partial<Record<RuleKey | "form", string>> });

const ACTION_UPDATE = "TOPIC_MASTERY_RULES_UPDATE";
const ACTION_DEFAULTS = "TOPIC_MASTERY_RULES_DEFAULTS";
const ACTION_FAILED = "TOPIC_MASTERY_RULES_UPDATE_FAILED";
const TARGET = "premium_system_configs";
const CONFLICT = "Someone changed these rules after you opened the page. Reload to see the current values.";
const FAILED = "The rules could not be saved. Nothing changed. Please try again.";

type Row = { config_value: unknown; is_enabled: boolean; updated_at: string };

export async function saveTopicMasteryRulesAction(input: {
  mode: "save" | "defaults";
  fields?: Record<string, unknown>;
  /** the row's updated_at when the editor was rendered; null when there was no row */
  expectedUpdatedAt: string | null;
}): Promise<MasteryRulesResult> {
  const auth = await guardAdminAction({ permission: "adaptive.configure" }); // TOPIC-MASTERY-1b D4
  if (!auth.ok) return auth;
  const mode = input?.mode === "defaults" ? "defaults" : input?.mode === "save" ? "save" : null;
  if (!mode) return actionFailure("VALIDATION", "Unknown request.");
  const expected = typeof input.expectedUpdatedAt === "string" && input.expectedUpdatedAt ? input.expectedUpdatedAt : null;

  let next = null as ReturnType<typeof validateRules> | null;
  if (mode === "save") {
    next = validateRules(rulesFromForm(input.fields ?? {}));
    if (!next.ok) return { ...actionFailure("VALIDATION", "Some values are not allowed. Nothing was saved."), fieldErrors: next.errors };
  }

  const db = createAdminServerSupabaseClient();
  const cur = await db.from("premium_system_configs").select("config_value, is_enabled, updated_at").eq("config_key", TOPIC_MASTERY_RULES_KEY).maybeSingle();
  if (cur.error) {
    reportWriteFailure({ fn: "saveTopicMasteryRulesAction", table: TARGET, op: "select", code: errorCode(cur.error) });
    return actionFailure("DB_ERROR", FAILED);
  }
  const row = (cur.data ?? null) as Row | null;
  if ((row?.updated_at ?? null) !== expected) return actionFailure("VALIDATION", CONFLICT);

  const before = rulesInForce(row);
  const oldValue = { is_enabled: row?.is_enabled ?? null, config_value: row?.config_value ?? null, in_force: before.source };
  let newValue: Record<string, unknown>;
  if (mode === "save" && next?.ok) {
    if (row?.is_enabled && before.source === "setting" && sameRules(before.rules, next.rules)) {
      return { ok: true, success: true, changed: false, message: "No change: these rules are already in force." };
    }
    newValue = { is_enabled: true, config_value: next.rules };
  } else {
    if (!row || !row.is_enabled) return { ok: true, success: true, changed: false, message: "No change: the defaults are already in force." };
    newValue = { is_enabled: false, config_value: row.config_value };
  }

  // D5 (a): audit FIRST — no audit row, no change
  const actor = { actor_id: auth.userId, actor_email: auth.userEmail || "unknown-admin" };
  const audit = await db.from("admin_audit_logs").insert({
    ...actor,
    action_type: mode === "save" ? ACTION_UPDATE : ACTION_DEFAULTS,
    target_entity: TARGET,
    target_id: TOPIC_MASTERY_RULES_KEY,
    old_value: oldValue as Json,
    new_value: newValue as Json,
  });
  if (audit.error) {
    reportWriteFailure({ fn: "saveTopicMasteryRulesAction", table: "admin_audit_logs", op: "insert", code: errorCode(audit.error) });
    return actionFailure("DB_ERROR", FAILED);
  }

  const now = new Date().toISOString();
  let writeCode: string | null = null;
  let conflict = false;
  if (row) {
    const upd = await db
      .from("premium_system_configs")
      .update({ config_value: newValue.config_value as never, is_enabled: newValue.is_enabled as boolean, updated_by: auth.userId, updated_at: now })
      .eq("config_key", TOPIC_MASTERY_RULES_KEY)
      .eq("updated_at", row.updated_at)
      .select("config_key");
    if (upd.error) writeCode = errorCode(upd.error) ?? "ERROR";
    else if (!upd.data?.length) conflict = true;
  } else {
    const ins = await db.from("premium_system_configs").insert({
      config_domain: TOPIC_MASTERY_RULES_DOMAIN,
      config_key: TOPIC_MASTERY_RULES_KEY,
      is_enabled: true,
      config_value: newValue.config_value as never,
      updated_by: auth.userId,
      updated_at: now,
    });
    if (ins.error) {
      if (errorCode(ins.error) === "23505") conflict = true; // someone created the row in between
      else writeCode = errorCode(ins.error) ?? "ERROR";
    }
  }

  if (conflict || writeCode) {
    reportWriteFailure({ fn: "saveTopicMasteryRulesAction", table: TARGET, op: row ? "update" : "insert", code: conflict ? "CONFLICT" : writeCode });
    const failed = await db.from("admin_audit_logs").insert({
      ...actor,
      action_type: ACTION_FAILED,
      target_entity: TARGET,
      target_id: TOPIC_MASTERY_RULES_KEY,
      old_value: oldValue as Json,
      new_value: newValue as Json,
      reason: conflict ? "CONFLICT" : `DB_ERROR ${writeCode}`,
    });
    if (failed.error) reportWriteFailure({ fn: "saveTopicMasteryRulesAction", table: "admin_audit_logs", op: "insert", code: errorCode(failed.error) });
    return actionFailure(conflict ? "VALIDATION" : "DB_ERROR", conflict ? CONFLICT : FAILED);
  }

  revalidatePath("/admin/system");
  return { ok: true, success: true, changed: true, message: mode === "save" ? "Saved. Students' topic statuses use these rules from now on." : "The default rules are in force again." };
}
