import "server-only";

/**
 * RBAC-FIX R-A — which accounts are on the team (Owner or an active role), for LISTS only: the "Team" label on the
 * student list, team accounts left out of student counts and rankings. Never an authorization (that is getAccess()).
 * Service role → public.fn_team_roles_of (≤ 1000 ids a call; the team tables have no client grants). Any error →
 * null, and the caller shows "not available" or fails its read — it never treats the accounts as students.
 */

import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

export interface TeamRow {
  isOwner: boolean;
  roleKeys: readonly string[];
}

const PER_CALL = 1000;

/** user id → team row, for the ids that are on the team; null when the read failed. */
export async function teamRolesOf(userIds: readonly string[]): Promise<Map<string, TeamRow> | null> {
  const ids = [...new Set(userIds)];
  const out = new Map<string, TeamRow>();
  if (!ids.length) return out;
  try {
    const sb = createAdminServerSupabaseClient();
    for (let i = 0; i < ids.length; i += PER_CALL) {
      const { data, error } = await sb.rpc("fn_team_roles_of", { p_user_ids: ids.slice(i, i + PER_CALL) });
      if (error || !Array.isArray(data)) return null;
      for (const r of data as Array<{ user_id: string; is_owner: boolean; role_keys: string[] | null }>) {
        out.set(r.user_id, { isOwner: r.is_owner === true, roleKeys: Array.isArray(r.role_keys) ? r.role_keys : [] });
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** The label shown on lists: "owner", the first role key, or "student". */
export function teamLabel(row: TeamRow | undefined): string {
  if (!row) return "student";
  if (row.isOwner) return "owner";
  return row.roleKeys[0] ?? "student";
}
