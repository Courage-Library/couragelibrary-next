/**
 * RBAC-FIX R-A — what the admin shell needs to know about the viewer, as plain data (safe to pass to client components):
 * derived ONLY from the guard's permissions (lib/auth/require-admin.ts), never from a role name. UI only — every page,
 * action and route still authorizes itself.
 */
import { PRESETS, type PermissionKey } from "@/lib/auth/permissions";

export interface AdminViewer {
  /** account menu label: "Owner", else the role names */
  label: string;
  /** search users (students.view_basic) */
  searchUsers: boolean;
  /** waiting counts the viewer may see: question reports, support tickets, community flags */
  reports: boolean;
  tickets: boolean;
  flags: boolean;
}

export function viewerOf(ctx: { isOwner: boolean; roleNames: readonly string[]; can: (k: PermissionKey) => boolean }): AdminViewer {
  return {
    label: ctx.isOwner ? "Owner" : ctx.roleNames.join(", ") || "Team",
    searchUsers: ctx.can("students.view_basic"),
    reports: ctx.can("question_reports.manage"),
    tickets: ctx.can("tickets.view"),
    flags: ctx.can("moderation.act"),
  };
}

/** Dev fixtures only: the Admin or Staff preset as a viewer (no session; the real shell uses the guard's answer). */
export function presetViewer(preset: "admin" | "staff"): { can: (k: PermissionKey) => boolean; viewer: AdminViewer } {
  const held = new Set<string>(PRESETS[preset].permissions);
  const can = (k: PermissionKey) => held.has(k);
  return { can, viewer: viewerOf({ isOwner: false, roleNames: [PRESETS[preset].name], can }) };
}
