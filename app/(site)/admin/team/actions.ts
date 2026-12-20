"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { guardAdminAction, type ActionFailure } from "@/lib/auth/require-admin";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { archiveRole, findTeamAccount, readTeamOverview, saveRole, setMemberRoles } from "@/services/team-access.service";
import {
  FIND_MESSAGES,
  WRITE_MESSAGES,
  canAssignRole,
  isUuid,
  memberTarget,
  newRoleKey,
  normaliseEmailInput,
  validateRoleInput,
  type FindReason,
} from "@/lib/admin/team-access";

/**
 * RBAC-RB — Settings › Team & roles. OWNER ONLY: every action is guarded first by roles.manage (an owner-only key: staff
 * and admins are refused here, and the page itself answers them 404). Every write is one of the EXISTING migration-178
 * Owner-only functions, called with the Owner's own session through services/team-access.service.ts (no service role, no
 * other write path):
 *   fn_team_member_set (add / change role / remove), fn_team_role_save (create / edit), fn_team_role_archive.
 * Each of them refuses anyone but the Owner again (MFA included) and writes one admin_audit_logs row per change.
 * The checks below refuse first with a clear message: the Owner as a target, archived roles, owner-only permissions,
 * an account that cannot be added. Adding never takes an account id from the browser — only the typed address,
 * looked up again here. Nothing returned here holds an e-mail address.
 */
export type TeamActionResult = { ok: true; message: string } | { ok: false; error: string } | ActionFailure;
export type FindAccountResult = { ok: true; reason: FindReason; message: string } | { ok: false; error: string } | ActionFailure;

const PATH = "/admin/team";
const refused = (code: string): TeamActionResult => ({ ok: false, error: WRITE_MESSAGES[code] ?? WRITE_MESSAGES.FAILED });


export async function findTeamAccountAction(payload: { email: string }): Promise<FindAccountResult> {
  const __auth = await guardAdminAction({ permission: "roles.manage" });
  if (!__auth.ok) return __auth;
  const email = normaliseEmailInput(payload?.email);
  if (!email) return { ok: false, error: "Type one whole email address (for example name@example.com)." };
  const r = await findTeamAccount(email);
  if (r === "INVALID_INPUT") return { ok: false, error: "Type one whole email address (for example name@example.com)." };
  if (!r) return { ok: false, error: "The account search didn't work. Try again." };
  return { ok: true, reason: r.reason, message: FIND_MESSAGES[r.reason] };
}

export async function addTeamMemberAction(payload: { email: string; roleId: string }): Promise<TeamActionResult> {
  const __auth = await guardAdminAction({ permission: "roles.manage" });
  if (!__auth.ok) return __auth;
  const email = normaliseEmailInput(payload?.email);
  if (!email) return { ok: false, error: "Type one whole email address." };
  const [ov, found] = await Promise.all([readTeamOverview(), findTeamAccount(email)]);
  if (!ov || !found || found === "INVALID_INPUT") return refused("FAILED");
  if (found.reason !== "OK" || !found.userId) return { ok: false, error: FIND_MESSAGES[found.reason] ?? WRITE_MESSAGES.NOT_ADDABLE };
  const role = canAssignRole(ov, payload?.roleId);
  if (!role) return refused("INVALID_ROLE");
  const w = await setMemberRoles(found.userId, [role.id]);
  if (w.dbCode) reportWriteFailure({ fn: "addTeamMemberAction", table: "team_members", op: "rpc", code: w.dbCode, ids: {} });
  if (!w.ok) return refused(w.code);
  revalidatePath(PATH);
  return { ok: true, message: `Added to the team as ${role.name}. They must set up an authenticator before opening any admin page.` };
}

export async function setTeamMemberRoleAction(payload: { userId: string; roleId: string }): Promise<TeamActionResult> {
  const __auth = await guardAdminAction({ permission: "roles.manage" });
  if (!__auth.ok) return __auth;
  const ov = await readTeamOverview();
  if (!ov) return refused("FAILED");
  const t = memberTarget(ov, payload?.userId);
  if (!t.ok) return refused(t.code);
  const role = canAssignRole(ov, payload?.roleId);
  if (!role) return refused("INVALID_ROLE");
  const w = await setMemberRoles(t.person.userId, [role.id]);
  if (w.dbCode) reportWriteFailure({ fn: "setTeamMemberRoleAction", table: "team_members", op: "rpc", code: w.dbCode, ids: {} });
  if (!w.ok) return refused(w.code);
  revalidatePath(PATH);
  return { ok: true, message: w.code === "UNCHANGED" ? "No change: they already have that role." : `Role changed to ${role.name}. It works on their next click.` };
}

export async function removeTeamMemberAction(payload: { userId: string }): Promise<TeamActionResult> {
  const __auth = await guardAdminAction({ permission: "roles.manage" });
  if (!__auth.ok) return __auth;
  const ov = await readTeamOverview();
  if (!ov) return refused("FAILED");
  const t = memberTarget(ov, payload?.userId);
  if (!t.ok) return refused(t.code);
  const w = await setMemberRoles(t.person.userId, []);
  if (w.dbCode) reportWriteFailure({ fn: "removeTeamMemberAction", table: "team_members", op: "rpc", code: w.dbCode, ids: {} });
  if (!w.ok) return refused(w.code);
  revalidatePath(PATH);
  return { ok: true, message: "Removed from the team. They lose admin access on their next click." };
}

export async function saveTeamRoleAction(payload: { roleId: string | null; name: string; description: string; permissions: string[] }): Promise<TeamActionResult & { roleId?: string }> {
  const __auth = await guardAdminAction({ permission: "roles.manage" });
  if (!__auth.ok) return __auth;
  const ov = await readTeamOverview();
  if (!ov) return refused("FAILED");
  const v = validateRoleInput(ov, { name: payload?.name, description: payload?.description, permissions: payload?.permissions });
  if (!v.ok) return refused(v.code);
  const existing = payload?.roleId == null ? null : isUuid(payload.roleId) ? ov.roles.find((r) => r.id === payload.roleId) : undefined;
  if (existing === undefined) return refused("NOT_FOUND");
  if (existing?.archived) return refused("ARCHIVED");
  const w = await saveRole({
    roleId: existing ? existing.id : null,
    key: existing ? existing.key : newRoleKey(v.name, randomBytes(4).toString("hex")),
    name: v.name,
    description: v.description,
    permissions: v.permissions,
  });
  if (w.dbCode) reportWriteFailure({ fn: "saveTeamRoleAction", table: "team_roles", op: "rpc", code: w.dbCode, ids: {} });
  if (!w.ok) return refused(w.code);
  revalidatePath(PATH);
  const roleId = w.roleId;
  const message = w.code === "CREATED" ? `Role ${v.name} created.` : w.code === "UNCHANGED" ? "No change to save." : `Role ${v.name} saved. Members get the change on their next click.`;
  return { ok: true, message, ...(isUuid(roleId) ? { roleId } : {}) };
}

export async function archiveTeamRoleAction(payload: { roleId: string; archived: boolean }): Promise<TeamActionResult> {
  const __auth = await guardAdminAction({ permission: "roles.manage" });
  if (!__auth.ok) return __auth;
  const ov = await readTeamOverview();
  if (!ov) return refused("FAILED");
  const role = isUuid(payload?.roleId) ? ov.roles.find((r) => r.id === payload.roleId) : undefined;
  if (!role || typeof payload?.archived !== "boolean") return refused("NOT_FOUND");
  if (role.builtin) return refused("PRESET_ARCHIVE");
  const w = await archiveRole(role.id, payload.archived);
  if (w.dbCode) reportWriteFailure({ fn: "archiveTeamRoleAction", table: "team_roles", op: "rpc", code: w.dbCode, ids: {} });
  if (!w.ok) return refused(w.code);
  revalidatePath(PATH);
  return {
    ok: true,
    message: payload.archived
      ? `Role ${role.name} archived.${role.memberCount ? ` Its ${role.memberCount} member${role.memberCount === 1 ? "" : "s"} lose its permissions on their next click.` : ""}`
      : `Role ${role.name} restored.`,
  };
}
