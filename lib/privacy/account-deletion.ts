/**
 * PRIVACY-1 Phase A (owner decision 123; mockup 127 approved 21 Dec 2026; migration 181): self-serve account
 * deletion with a 15-day undo (7 until migration 188). Pure helpers and constants only (middleware-safe: no server-only imports).
 *
 * Flow (docs/legal/ACCOUNT_DELETION_DESIGN_2.md):
 *   Settings › Profile — red "Delete my account" link → /settings/account/delete ("What happens" list + one tick)
 *   → /settings/account/delete/confirm (a FRESH sign-in: Google or password; the database checks the session's sign-in
 *   time) → fn_request_account_deletion → signed out everywhere → /account/deleted?until=… (date + countdown)
 *   → a sign-in within 15 days → every page sends the account to /account/restore → one explicit "Restore my account" tap.
 *   After the 15 days the erase job (POST /api/cron/account-erase → fn_erase_next_account) deletes the account.
 *
 * Behind ACCOUNT_DELETION_ENABLED (exactly "true"; default OFF — DEPLOY-BEFORE-ACTIVATE: on only after migration 181 is
 * applied and this code runs in production). Off → Settings keeps the e-mail request link. The restore gate below
 * works with the flag off too, so an account that is already pending is never stuck.
 */

/** the "Deleted user" account of migration 181 (fixed id; no e-mail, no profile, cannot sign in) */
export const TOMBSTONE_USER_ID = "dead0000-0000-4000-8000-000000000001";
/** app_metadata flag written ONLY by the database (fn_request_account_deletion / fn_restore_account) */
export const DELETION_PENDING_FLAG = "deletion_pending";
export const DELETED_USER_LABEL = "Deleted user";
/** ONBOARD-FIX-1 Part B (migration 188, owner 26 Dec 2026): 15 days (was 7) — the fresh sign-in and the explicit "Restore my account" stay */
export const UNDO_DAYS = 15;

export const DELETE_START_PATH = "/settings/account/delete";
export const DELETE_CONFIRM_PATH = "/settings/account/delete/confirm";
export const PENDING_PATH = "/account/deleted";
export const RESTORE_PATH = "/account/restore";
/** the tick on the "What happens" screen travels to the confirm screen as ?understood=1 and back as this form field */
export const UNDERSTOOD_FIELD = "understood";

export function isAccountDeletionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ACCOUNT_DELETION_ENABLED === "true";
}

/** The account has a pending deletion: ONLY the server-written app_metadata flag counts (exactly boolean true). */
export function hasDeletionPending(appMetadata: Record<string, unknown> | null | undefined): boolean {
  return appMetadata?.[DELETION_PENDING_FLAG] === true;
}

const EXEMPT_EXACT = new Set([RESTORE_PATH, PENDING_PATH, "/", "/privacy", "/terms", "/refund-policy", "/shipping-policy", "/contact", "/grievance", "/help", "/about", "/robots.txt", "/sitemap.xml", "/manifest.webmanifest"]);
const EXEMPT_PREFIXES = ["/auth/", "/api/", "/_next/", "/images/", "/email/"];

/** Paths a signed-in, pending account may still open (restore + pending pages, auth incl. sign-out, APIs, legal pages). */
export function isRestoreGateExempt(pathname: string): boolean {
  if (EXEMPT_EXACT.has(pathname)) return true;
  return EXEMPT_PREFIXES.some((p) => pathname.startsWith(p));
}

/** The signed-in user (as getUser() returns it) has a pending deletion — server-written app_metadata only. */
export function isDeletionPendingUser(user: { app_metadata?: Record<string, unknown> | null } | null | undefined): boolean {
  return hasDeletionPending(user?.app_metadata);
}

/**
 * Middleware decision: true → redirect to /account/restore. GET page requests only (a server-action POST is never
 * redirected mid-flight); signed-in users only; never for exempt paths. Reads ONLY app_metadata (never user_metadata).
 */
export function needsRestoreGate(input: { method: string; pathname: string; user: { app_metadata?: Record<string, unknown> | null } | null | undefined }): boolean {
  if (!input.user || input.method !== "GET") return false;
  if (isRestoreGateExempt(input.pathname)) return false;
  return hasDeletionPending(input.user.app_metadata);
}

const ISO_RX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

/** A deletion date from the database or from ?until= — a valid ISO time within the next 8 days, else null. */
export function parseEraseAfter(value: unknown, now: Date = new Date()): Date | null {
  if (typeof value !== "string" || value.length > 40 || !ISO_RX.test(value)) return null;
  const d = new Date(value);
  const ms = d.getTime() - now.getTime();
  if (Number.isNaN(d.getTime()) || ms < -36 * 3600 * 1000 || ms > (UNDO_DAYS + 1) * 24 * 3600 * 1000) return null;
  return d;
}

/** "28 Dec" in India time (the date the account is deleted on). */
export function formatEraseDate(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(d);
}

/** Whole days left to change one's mind (0–7; rounded up, so a fresh request shows 7). */
export function daysLeft(d: Date, now: Date = new Date()): number {
  const days = Math.ceil((d.getTime() - now.getTime()) / (24 * 3600 * 1000));
  return Math.max(0, Math.min(UNDO_DAYS, days));
}

/**
 * Admin users cards: the "Deleted user" account has no e-mail, so fn_admin_user_counts counts it as a real account —
 * the cards take it off again once it exists (owner, 21 Dec 2026). Never below 0; nothing else changes.
 */
export function countsWithoutTombstone<T extends { authReal: number }>(counts: T | null, tombstoneExists: boolean): T | null {
  return counts && tombstoneExists ? { ...counts, authReal: Math.max(0, counts.authReal - 1) } : counts;
}

/** Why the account cannot delete itself here → the screen shows "Ask the owner". */
export type DeletionBlocker = "TEAM_ACCOUNT" | "STAFF_HISTORY" | "INSTITUTE_OWNER" | "TOMBSTONE";
export function blockerOf(value: unknown): DeletionBlocker | null {
  return value === "TEAM_ACCOUNT" || value === "STAFF_HISTORY" || value === "INSTITUTE_OWNER" || value === "TOMBSTONE" ? value : null;
}

/** Fixed answers of the request action (never Supabase text). */
export const DELETE_ERRORS = {
  "not-confirmed": "Tick the box on the previous screen to continue.",
  "wrong-password": "That password is not right. Try again, or continue with Google.",
  "other-account": "That is a different account. Sign in with the account you want to delete.",
  "reauth-required": "Please sign in again to confirm it's you.",
  blocked: "This account can't be deleted here. Ask the owner.",
  "captcha-required": "Please complete the security check.",
  "captcha-failed": "The security check failed. Please try again.",
  "google-failed": "Google sign-in didn't work. Try again, or use your password.",
  unavailable: "Something went wrong. Nothing was deleted. Please try again.",
} as const;
export type DeleteErrorCode = keyof typeof DELETE_ERRORS;
export interface DeleteState {
  error?: string;
  code?: DeleteErrorCode;
}
export const deleteFail = (code: DeleteErrorCode): DeleteState => ({ error: DELETE_ERRORS[code], code });
