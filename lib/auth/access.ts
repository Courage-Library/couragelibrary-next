import "server-only";

/**
 * RBAC-FIX R-A (owner decisions 20 Dec 2026, docs/auth/RBAC_FIX_DESIGN.md §5) — THE access read.
 *
 * - One read per request (React `cache`): the session (auth.getUser) and public.fn_my_access() run in parallel; the
 *   database answers from the team tables of migration 178 (Owner + roles → permissions), never from app_metadata or
 *   user_metadata. The two user ids must match; any error, a missing or malformed answer → NO access (fails closed).
 * - MFA: the database flag (security_settings.admin_mfa_required, read by fn_my_access) is the switch; the server env
 *   ADMIN_MFA_REQUIRED=true can only force it ON, never off. A team member whose session is not AAL2 while MFA is
 *   required holds NO permission (the database already returns none when its own flag is on).
 * - `isTeam` is not an authorization: it only decides "send to the MFA page" vs "not found", and shows the studio link.
 */

import { cache } from "react";
import { cookies } from "next/headers";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState, type SessionState } from "@/lib/auth/session-state";
import { isPermissionKey, type PermissionKey } from "@/lib/auth/permissions";
import { isAdminMfaRequired, type AalLevel } from "@/lib/auth/mfa";

export interface Access {
  isOwner: boolean;
  /** Owner or a member of at least one active role. NOT an authorization. */
  isTeam: boolean;
  /** Role names (for display only). */
  roles: readonly string[];
  mfaRequired: boolean;
  aal: AalLevel;
  /** False when MFA is required and this session is not AAL2: then `permissions` is empty. */
  mfaOk: boolean;
  permissions: ReadonlySet<PermissionKey>;
}

export type SessionUser = { id: string; email?: string | null; app_metadata?: Record<string, unknown> | null; user_metadata?: Record<string, unknown> | null };

export type AccessState =
  | { state: "none" }
  | { state: "error" }
  | { state: "user"; user: SessionUser; access: Access };

export const NO_ACCESS: Access = Object.freeze({
  isOwner: false,
  isTeam: false,
  roles: Object.freeze([]) as readonly string[],
  mfaRequired: false,
  aal: null,
  mfaOk: false,
  permissions: new Set<PermissionKey>(),
});

/**
 * Pure: turns the fn_my_access() JSON into Access for `uid`. Anything unexpected → NO_ACCESS (fails closed).
 * Exported for the offline gate (RBAC-RA).
 */
export function parseAccess(raw: unknown, uid: string, envForcesMfa: boolean): Access {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return NO_ACCESS;
  const r = raw as Record<string, unknown>;
  if (typeof r.uid !== "string" || r.uid !== uid) return NO_ACCESS;
  if (typeof r.is_owner !== "boolean" || typeof r.is_team !== "boolean" || typeof r.mfa_ok !== "boolean" || typeof r.mfa_required !== "boolean") return NO_ACCESS;
  if (!Array.isArray(r.permissions) || !Array.isArray(r.roles)) return NO_ACCESS;
  const aal: AalLevel = r.aal === "aal2" ? "aal2" : r.aal === "aal1" ? "aal1" : null;
  const mfaRequired = r.mfa_required || envForcesMfa;
  const mfaOk = r.mfa_ok && (!mfaRequired || aal === "aal2");
  const isTeam = r.is_team || r.is_owner;
  const permissions = new Set<PermissionKey>();
  if (mfaOk && isTeam) for (const k of r.permissions) if (isPermissionKey(k)) permissions.add(k);
  const roles = r.roles
    .map((x) => (x && typeof x === "object" && typeof (x as { name?: unknown }).name === "string" ? (x as { name: string }).name : null))
    .filter((x): x is string => x !== null);
  return { isOwner: r.is_owner, isTeam, roles, mfaRequired, aal, mfaOk, permissions };
}

/** True when the request carries a Supabase auth cookie (then the access read runs in parallel with getUser). */
async function hasAuthCookie(): Promise<boolean> {
  try {
    return (await cookies()).getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
  } catch {
    return true;
  }
}

/** The session and its access, read once per request. Never throws. */
export const getAccess = cache(async (): Promise<AccessState> => {
  try {
    const supabase = await createServerSupabaseClient();
    const rpc = () =>
      supabase.rpc("fn_my_access").then(
        (r) => (r.error ? { failed: true as const } : { failed: false as const, data: r.data as unknown }),
        () => ({ failed: true as const }),
      );
    const early = (await hasAuthCookie()) ? rpc() : null;
    const session = await getSessionState<SessionUser>(supabase);
    if (session.state !== "user") return session as SessionState<never> as AccessState;
    const res = await (early ?? rpc());
    const access = res.failed ? NO_ACCESS : parseAccess(res.data, session.user.id, isAdminMfaRequired());
    return { state: "user", user: session.user, access };
  } catch {
    return { state: "error" };
  }
});

/** Does the current session hold `key` (MFA included)? Never throws; any doubt → false. */
export async function hasPermission(key: PermissionKey): Promise<boolean> {
  const s = await getAccess();
  return s.state === "user" && s.access.permissions.has(key);
}
