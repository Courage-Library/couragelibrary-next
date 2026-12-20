import "server-only";

/**
 * COURAGE LIBRARY — CANONICAL ADMIN AUTHORIZATION GUARD (SEC-1B)
 *
 * The single place that decides whether the current request may perform an admin action.
 *
 * - Identity comes ONLY from the session (Supabase server client → auth.getUser()). No function
 *   here accepts a caller-supplied user id.
 * - RBAC-FIX R-A (owner decisions 20 Dec 2026): access comes ONLY from the team tables (migration 178) through
 *   getAccess() / fn_my_access() — the Owner holds every permission, a member the union of its roles' permissions.
 *   app_metadata and user_metadata decide nothing. EVERY call names its permission (or an any-of list) from
 *   lib/auth/permissions.ts; gate RBAC-RA pins each call site's key.
 * - AUTH-1 decision #60: there is NO email-based grant. The former ADMIN_EMAILS fallback is removed; an
 *   email address (any provider, verified or not) never makes anyone admin or staff.
 * - Fail-closed: requireAdmin() throws AuthorizationError; the action/route helpers convert that
 *   into a uniform denial. Any unexpected error while resolving the session is a denial too.
 */

import { NextResponse } from "next/server";
import { ADMIN_MFA_PATH } from "./mfa";
import { notFound, redirect } from "next/navigation";
import { sanitizeAdminPath } from "@/lib/auth/safe-redirect";
import { getAccess, type AccessState } from "@/lib/auth/access";
import type { PermissionKey } from "@/lib/auth/permissions";

export type AuthorizationCode = "UNAUTHORIZED" | "FORBIDDEN";
export type ActionFailureCode = AuthorizationCode | "DB_ERROR" | "VALIDATION";

export class AuthorizationError extends Error {
  readonly code: AuthorizationCode;
  constructor(code: AuthorizationCode, message?: string) {
    super(message || (code === "UNAUTHORIZED" ? "Sign in required." : "You do not have permission to perform this action."));
    this.name = "AuthorizationError";
    this.code = code;
  }
}

/** One permission, or a list of which ANY ONE suffices (shared loaders used by several pages). */
export type PermissionRequirement = PermissionKey | readonly PermissionKey[];

export interface AdminContext {
  userId: string;
  /** Session email (used for audit actor_email); empty string if the account has none. */
  userEmail: string;
  isOwner: boolean;
  /** the viewer's role names (display only) */
  roleNames: readonly string[];
  permissions: ReadonlySet<PermissionKey>;
  /** Does this session hold `key`? (MFA already applied.) */
  can: (key: PermissionKey) => boolean;
}

export interface RequireAdminOptions {
  /** The permission this action / page / route needs (lib/auth/permissions.ts). Required. */
  permission: PermissionRequirement;
}

/** Uniform failure result for server actions. `success: false` keeps legacy callers fail-closed. */
export interface ActionFailure {
  ok: false;
  success: false;
  error: ActionFailureCode;
  /** Same as error; matches existing { success, code, error } result shapes. */
  code: ActionFailureCode;
  message: string;
  data?: undefined;
}

export type GuardResult = ({ ok: true; isAdmin: true } & AdminContext) | ActionFailure;

/** Pure: does `held` satisfy `need`? An empty any-of list is never satisfied. Exported for tests. */
export function satisfies(held: ReadonlySet<PermissionKey>, need: PermissionRequirement): boolean {
  return typeof need === "string" ? held.has(need) : need.length > 0 && need.some((k) => held.has(k));
}

const MFA_MESSAGE = "Two-step verification is required for admin actions. Verify your authenticator code first.";

function contextOf(s: Extract<AccessState, { state: "user" }>): AdminContext {
  const permissions = s.access.permissions;
  return { userId: s.user.id, userEmail: s.user.email ?? "", isOwner: s.access.isOwner, roleNames: s.access.roles, permissions, can: (k) => permissions.has(k) };
}

/** Throws AuthorizationError unless the session holds the permission (MFA included). */
export async function requireAdmin(opts: RequireAdminOptions): Promise<AdminContext> {
  // AUTH-1 2a: tri-state read. "error" (Supabase unreachable) is a denial too: admin guards fail closed.
  const s = await getAccess();
  if (s.state === "error") throw new AuthorizationError("UNAUTHORIZED", "We couldn't confirm your sign-in. Please try again.");
  if (s.state === "none") throw new AuthorizationError("UNAUTHORIZED");
  if (s.access.isTeam && !s.access.mfaOk) throw new AuthorizationError("FORBIDDEN", MFA_MESSAGE);
  if (!satisfies(s.access.permissions, opts.permission)) throw new AuthorizationError("FORBIDDEN");
  return contextOf(s);
}

/** Login page used for anonymous admin page requests. */
export const ADMIN_LOGIN_PATH = "/auth/login";
/** AUTH-1 2a: retry page used when the session cannot be confirmed (Supabase unreachable). */
export const SESSION_UNAVAILABLE_PATH = "/auth/unavailable";

/**
 * `next` target for the login redirect: only a relative /admin path (no scheme, host, `//`, `..`,
 * query or fragment); anything else falls back to "/admin". Prevents open redirects.
 * SEC-1D: one implementation — the shared sanitizer plus the /admin constraint.
 */
export function sanitizeAdminNext(path: unknown): string {
  return sanitizeAdminPath(path);
}

export interface RequireAdminPageOptions extends RequireAdminOptions {
  /** This page's path, used only as the post-login `next` target (sanitized). */
  path?: string;
}

async function pageAccess(path: string | undefined): Promise<Extract<AccessState, { state: "user" }>> {
  const s = await getAccess();
  if (s.state === "error") redirect(`${SESSION_UNAVAILABLE_PATH}?next=${encodeURIComponent(sanitizeAdminNext(path))}`);
  if (s.state === "none") redirect(`${ADMIN_LOGIN_PATH}?next=${encodeURIComponent(sanitizeAdminNext(path))}`);
  return s;
}

/**
 * SEC-1C page guard (layouts are not security boundaries). Must be the FIRST awaited call in every
 * app/(site)/admin page and generateMetadata, before any data fetch.
 *   anonymous / session error → redirect to login / the retry page (?next=<sanitized /admin path>)
 *   a team member whose session still needs MFA → the MFA page
 *   no permission (students included) → notFound()
 * Same session-only identity as requireAdmin; never accepts a user id.
 */
export async function requireAdminPage(opts: RequireAdminPageOptions): Promise<AdminContext> {
  const s = await pageAccess(opts.path);
  if (s.access.isTeam && !s.access.mfaOk) redirect(`${ADMIN_MFA_PATH}?next=${encodeURIComponent(sanitizeAdminNext(opts.path))}`);
  if (!satisfies(s.access.permissions, opts.permission)) notFound();
  return contextOf(s);
}

/**
 * Pages every team member may open whatever their permissions: the admin layout and the MFA page itself
 * (`allowAal1`: ONLY the MFA enrol / verify page renders for a session that still needs MFA). Students → notFound().
 */
export async function requireTeamPage(opts: { path?: string; allowAal1?: boolean }): Promise<AdminContext> {
  const s = await pageAccess(opts.path);
  if (!s.access.isTeam) notFound();
  if (!opts.allowAal1 && !s.access.mfaOk) redirect(`${ADMIN_MFA_PATH}?next=${encodeURIComponent(sanitizeAdminNext(opts.path))}`);
  return contextOf(s);
}

export function actionFailure(code: ActionFailureCode, message: string): ActionFailure {
  return { ok: false, success: false, error: code, code, message };
}

/** Server-action helper: never throws; returns a uniform denial or the admin context. */
export async function guardAdminAction(opts: RequireAdminOptions): Promise<GuardResult> {
  try {
    const ctx = await requireAdmin(opts);
    return { ok: true, isAdmin: true, ...ctx };
  } catch (err) {
    const code: AuthorizationCode = err instanceof AuthorizationError ? err.code : "UNAUTHORIZED";
    return actionFailure(code, code === "UNAUTHORIZED" ? "Sign in required." : "You do not have permission to perform this action.");
  }
}

/** API-route helper: never throws; a denial carries a ready 401/403 response. */
export async function guardAdminRoute(
  opts: RequireAdminOptions
): Promise<({ ok: true; isAdmin: true } & AdminContext) | { ok: false; response: NextResponse }> {
  const res = await guardAdminAction(opts);
  if (res.ok) return res;
  const status = res.error === "UNAUTHORIZED" ? 401 : 403;
  return { ok: false, response: NextResponse.json({ ok: false, success: false, error: res.error, message: res.message }, { status }) };
}

const DB_ERROR_HINT = /violates|duplicate key|relation |column |syntax error|permission denied|does not exist|null value|foreign key|PGRST|JWT|connection|timeout|fetch failed|ECONN|ETIMEDOUT|invalid input syntax/i;

/**
 * Maps a caught error to a safe action failure. Database/infrastructure errors become DB_ERROR with a
 * generic message (details logged server-side, no secrets); application-thrown messages
 * (validation, workflow rules) pass through as VALIDATION.
 */
export function toActionFailure(context: string, err: unknown): ActionFailure {
  if (err instanceof AuthorizationError) return actionFailure(err.code, err.message);
  const e = err as { code?: unknown; message?: unknown } | null;
  const message = typeof e?.message === "string" ? e.message : "";
  const looksDb = (typeof e?.code === "string" && /^([0-9A-Z]{5}|PGRST\w+)$/.test(e.code)) || DB_ERROR_HINT.test(message) || !message;
  if (looksDb) {
    console.error(`[${context}] database/storage error: ${typeof e?.code === "string" ? e.code : "unknown"}`);
    return actionFailure("DB_ERROR", "The change could not be saved. Please try again.");
  }
  return actionFailure("VALIDATION", message);
}

/** Failure for a returned (not thrown) Supabase/PostgREST error object. */
export function dbFailure(context: string, err: unknown): ActionFailure {
  const e = err as { code?: unknown } | null;
  console.error(`[${context}] database error: ${typeof e?.code === "string" ? e.code : "unknown"}`);
  return actionFailure("DB_ERROR", "The change could not be saved. Please try again.");
}

/** API-route counterpart of toActionFailure: 400 VALIDATION, 500 DB_ERROR, 401/403 authorization. */
export function toRouteErrorResponse(context: string, err: unknown): NextResponse {
  const f = toActionFailure(context, err);
  const status = f.error === "VALIDATION" ? 400 : f.error === "UNAUTHORIZED" ? 401 : f.error === "FORBIDDEN" ? 403 : 500;
  return NextResponse.json({ ok: false, success: false, error: f.error, message: f.message }, { status });
}

const GENERIC_DB_MESSAGE = "The change could not be saved. Please try again.";

/** True if a message looks like raw database/infrastructure error text. */
export function isDbLikeMessage(message: unknown): boolean {
  return typeof message === "string" && DB_ERROR_HINT.test(message);
}

/** Returns the message unless it is raw database/infrastructure text (then a generic message). */
export function safeMessage(message: string): string {
  return isDbLikeMessage(message) ? GENERIC_DB_MESSAGE : message;
}

/**
 * Boundary scrub for results passed through from services: keeps the result's shape and type, but
 * on a failure (success === false or ok === false) replaces DB-like `error` / `message` strings with
 * a generic message (logged server-side). Successful results are returned unchanged.
 */
export function sanitizeActionResult<T>(context: string, res: T): T {
  if (!res || typeof res !== "object") return res;
  const r = res as Record<string, unknown>;
  const looksFailed = r.success === false || r.ok === false || (r.error != null && r.success !== true && r.ok !== true);
  if (!looksFailed) return res;
  let scrubbed = false;
  const out: Record<string, unknown> = { ...r };
  for (const key of ["error", "message"]) {
    const v = out[key];
    if (isDbLikeMessage(v)) {
      out[key] = key === "error" && r.ok === false ? "DB_ERROR" : GENERIC_DB_MESSAGE;
      scrubbed = true;
    } else if (v && typeof v === "object" && isDbLikeMessage((v as { message?: unknown }).message)) {
      out[key] = { ...(v as object), message: GENERIC_DB_MESSAGE };
      scrubbed = true;
    }
  }
  if (scrubbed) console.error(`[${context}] database error text scrubbed from result`);
  return out as T;
}
