import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { quarantinedClient } from "@/lib/supabase/quarantine";
import { parseFindAnswer, parseTeamOverview, type FindReason, type TeamActivityRow, type TeamOverview } from "@/lib/admin/team-access";

/**
 * RBAC-RB — the reads behind Settings › Team & roles. Every read runs as the SIGNED-IN USER (the session client, never
 * the service role); the database answers only the Owner (fn_is_owner(), MFA included):
 *   - fn_team_overview()          migration 180 (catalog, roles, the Owner + members; e-mails masked in the database)
 *   - fn_team_find_account(email) migration 180 (one exact address → reason + user id)
 *   - admin_audit_logs TEAM_*     179's rule: audit.view + roles.manage (the Owner); actor_email is never selected
 * The callers (page + actions) check the Owner first (requireAdminPage / guardAdminAction with roles.manage).
 *
 * The WRITES are the existing migration-178 Owner-only functions, also with the Owner's own session (the actions call
 * these wrappers after their own checks): fn_team_member_set, fn_team_role_save, fn_team_role_archive. Each answers
 * { ok, code } and writes its own admin_audit_logs row.
 *
 * TYPES-1:C-RBAC-RB-180 — QUARANTINED: (1) until migration 180 is applied and `npm run db:types` lists
 * fn_team_overview / fn_team_find_account; (2) fn_team_role_save creates a role with p_role_id NULL (and no description
 * with NULL), which the generated Args mark non-null. Only these rpc calls use the untyped client (register:
 * docs/reports/types/TYPES1_ESCAPES.json); member_set / role_archive stay typed.
 */
const TAG = "TYPES-1:C-RBAC-RB-180" as const;

export type WriterAnswer = { ok: true; code: string; roleId: string | null } | { ok: false; code: string };

function writerAnswer(data: unknown, error: { code?: string } | null): WriterAnswer {
  if (error) return { ok: false, code: "FAILED" };
  const d = data as { ok?: unknown; code?: unknown; role_id?: unknown } | null;
  const code = typeof d?.code === "string" ? d.code : "FAILED";
  if (d?.ok !== true) return { ok: false, code };
  return { ok: true, code, roleId: typeof d.role_id === "string" ? d.role_id : null };
}

/** fn_team_member_set (178): the account's roles become exactly roleIds ([] = removed from the team) */
export async function setMemberRoles(userId: string, roleIds: string[]): Promise<WriterAnswer & { dbCode?: string }> {
  try {
    const sb = await createServerSupabaseClient();
    const { data, error } = await sb.rpc("fn_team_member_set", { p_user_id: userId, p_role_ids: roleIds });
    return { ...writerAnswer(data, error), ...(error ? { dbCode: error.code } : {}) };
  } catch {
    return { ok: false, code: "FAILED" };
  }
}

/** fn_team_role_save (178): create (roleId null, a new key) or edit (roleId + its fixed key) */
export async function saveRole(a: { roleId: string | null; key: string; name: string; description: string | null; permissions: string[] }): Promise<WriterAnswer & { dbCode?: string }> {
  try {
    const sb = await createServerSupabaseClient();
    const { data, error } = await quarantinedClient(sb, TAG).rpc("fn_team_role_save", {
      p_role_id: a.roleId, p_key: a.key, p_name: a.name, p_description: a.description, p_permissions: a.permissions,
    });
    return { ...writerAnswer(data, error), ...(error ? { dbCode: error.code } : {}) };
  } catch {
    return { ok: false, code: "FAILED" };
  }
}

/** fn_team_role_archive (178): archive / restore (roles are never deleted) */
export async function archiveRole(roleId: string, archived: boolean): Promise<WriterAnswer & { dbCode?: string }> {
  try {
    const sb = await createServerSupabaseClient();
    const { data, error } = await sb.rpc("fn_team_role_archive", { p_role_id: roleId, p_archived: archived });
    return { ...writerAnswer(data, error), ...(error ? { dbCode: error.code } : {}) };
  } catch {
    return { ok: false, code: "FAILED" };
  }
}

export async function readTeamOverview(): Promise<TeamOverview | null> {
  try {
    const sb = await createServerSupabaseClient();
    const { data, error } = await quarantinedClient(sb, TAG).rpc("fn_team_overview");
    if (error) return null;
    return parseTeamOverview(data);
  } catch {
    return null;
  }
}

/** one exact address (already normalised by the caller) → reason + user id; null = the read failed */
export async function findTeamAccount(email: string): Promise<{ reason: FindReason; userId: string | null } | "INVALID_INPUT" | null> {
  try {
    const sb = await createServerSupabaseClient();
    const { data, error } = await quarantinedClient(sb, TAG).rpc("fn_team_find_account", { p_email: email });
    if (error) return null;
    return parseFindAnswer(data);
  } catch {
    return null;
  }
}

/** the newest 100 team changes (TEAM_* rows); null = the read failed */
export async function readTeamActivity(): Promise<TeamActivityRow[] | null> {
  try {
    const sb = await createServerSupabaseClient();
    const { data, error } = await sb
      .from("admin_audit_logs")
      .select("id, action_type, actor_id, target_id, old_value, new_value, created_at")
      .like("action_type", "TEAM_%")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error || !Array.isArray(data)) return null;
    return data.map((r) => ({ id: r.id, action: r.action_type, actorId: r.actor_id, targetId: r.target_id, oldValue: r.old_value, newValue: r.new_value, at: r.created_at }));
  } catch {
    return null;
  }
}
