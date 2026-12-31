/**
 * AUTH-1 Stage 2a: the ONLY texts the auth pages show. Supabase / provider error text is never rendered: every
 * failure maps to a fixed code here, and the login page renders `?m=CODE` only for codes in AUTH_NOTICES (anything
 * else is ignored). Pure: shared by server actions, route handlers, pages and offline tests.
 */

export type AuthNoticeTone = "success" | "info" | "error";

/** Messages a page may show from the URL (`?m=CODE`). */
export const AUTH_NOTICES = {
  "check-email": { tone: "info", text: "Check your email. If the address can be used, we've sent a link to continue. The link works on any device." },
  "email-confirmed": { tone: "success", text: "Your email is confirmed. You're signed in." },
  "password-updated": { tone: "success", text: "Your password has been updated. Please sign in with your new password." },
  "signed-out": { tone: "success", text: "You've been signed out." },
  // SIGNED-IN-DEVICES (owner text 26 Dec 2026): this device's session was ended elsewhere (another device's "Sign out",
  // "Sign out all other devices" or "Sign out of all devices")
  "device-signed-out": { tone: "info", text: "You were signed out on this device. Sign in again to continue." },
  "link-expired": { tone: "error", text: "That link is invalid or has expired. Please request a new one." },
  "oauth-failed": { tone: "error", text: "We couldn't complete that sign-in. Please try again." },
  // AUTH-1 2b-1a: after a failed Google attempt the sign-in page reloads in full with ?m=<code>; same fixed texts as the
  // action errors below (scripts/test_auth1_2b1.cjs T-16 checks they stay identical)
  "google-failed": { tone: "error", text: "We couldn't sign you in with Google. Please try again, or use your email and password." },
  "google-nonce": { tone: "error", text: "Your sign-in session expired. Please try again." },
  "signup-closed": { tone: "info", text: "Registrations are not open yet." },
  // AUTH-1 2b-2: Turnstile codes (a failed Google attempt reloads with ?m=, so they must be renderable here too)
  "captcha-required": { tone: "error", text: "Please complete the security check and try again." },
  "captcha-failed": { tone: "error", text: "The security check didn't work. Please try again." },
  // AUTH-HARDEN-1: a new Google account without the consent box reloads with ?m=age-required (AUTH-UX-1: no age number
  // on any auth screen — the eligibility rule lives in the Terms; the consent references it)
  "age-required": { tone: "error", text: "Please accept the Terms and Privacy Policy to continue." },
  // AUTH-UX-1 (owner decision 1): a NEW Google account from the sign-in page is refused (age-required) and sent to Create
  // account, which has the consent box and "Sign up with Google"
  "new-account": { tone: "info", text: "Looks like you're new here. Accept the Terms and Privacy Policy to create your account." },
  generic: { tone: "error", text: "Something went wrong on our side. Please try again in a few minutes." },
} as const satisfies Record<string, { tone: AuthNoticeTone; text: string }>;

export type AuthNoticeCode = keyof typeof AUTH_NOTICES;

/** Allow-list lookup for `?m=`: unknown or malformed codes return null (and are ignored). */
export function authNotice(code: unknown): { tone: AuthNoticeTone; text: string } | null {
  if (typeof code !== "string" || !Object.prototype.hasOwnProperty.call(AUTH_NOTICES, code)) return null;
  return AUTH_NOTICES[code as AuthNoticeCode];
}

/** Errors a form action may return. */
export const AUTH_ERRORS = {
  "missing-fields": "Please fill in all the fields.",
  "invalid-email": "Please enter a valid email address.",
  "invalid-credentials": "Email or password is incorrect. Try again or reset your password.",
  "email-not-confirmed": "Please confirm your email first. Check your inbox for the link we sent.",
  "weak-password": "Use at least 8 characters, with both letters and numbers.",
  // AUTH-HARDEN-1 (owner, 2026-12-21): Supabase's leaked-password check (HaveIBeenPwned) refused the new password
  "leaked-password": "This password has appeared in a data leak. Please choose a different one.",
  // AUTH-HARDEN-1: "Secure password change" — a session older than 24 h may not change the password without re-checking
  "reauth-needed": "For your security, please use \"Forgot password?\" to get a fresh link, then set your new password there.",
  "password-mismatch": "The two passwords don't match.",
  "rate-limited": "Too many attempts. Please wait a few minutes and try again.",
  // AUTH-RESIL (owner D5, 31 Dec 2026): a reset / code e-mail could not be sent because Supabase could not be reached
  // (never for an answer that depends on the address: lib/auth/otp-attempts.ts isSendOutage)
  "send-failed": "We couldn't send the email right now. Try again in a few minutes.",
  "signup-closed": "Registrations are not open yet.",
  "session-missing": "Your reset link has expired. Please request a new one.",
  // AUTH-1 2b-1 (decision #66): Sign in with Google. "signup-closed" above doubles as the registrations-closed code.
  "google-disabled": "Google sign-in is not available right now. Please sign in with your email and password.",
  "google-failed": "We couldn't sign you in with Google. Please try again, or use your email and password.",
  "google-nonce": "Your sign-in session expired. Please try again.",
  // AUTH-1 2b-2: Cloudflare Turnstile (verified by Supabase); same texts as the ?m= notices above
  "captcha-required": "Please complete the security check and try again.",
  "captcha-failed": "The security check didn't work. Please try again.",
  // AGE-18 (owner decision): the sign-up consent box is required while AGE_GATE_ENABLED (AUTH-UX-1: wording without an
  // age number; enforcement unchanged)
  "age-required": "Please accept the Terms and Privacy Policy to continue.",
  generic: "Something went wrong on our side. Please try again in a few minutes.",
} as const;

export type AuthErrorCode = keyof typeof AUTH_ERRORS;

/**
 * Our password rule (decision #60.5): ≥ 8 characters with letters and digits — enforced HERE on sign-up and reset. The
 * Supabase dashboard setting must never be STRICTER than this (AUTH-HARDEN-1: the owner sets minimum length 8 with
 * "Letters and digits"; until then Supabase's own minimum was lower, so this rule was the only one that applied).
 */
export const PASSWORD_MIN_LENGTH = 8;
export function isAcceptablePassword(pw: unknown): boolean {
  return typeof pw === "string" && pw.length >= PASSWORD_MIN_LENGTH && /[A-Za-z]/.test(pw) && /\d/.test(pw);
}

export function isPlausibleEmail(email: unknown): boolean {
  return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

type ErrLike = { message?: string; code?: string; status?: number; name?: string; reasons?: unknown };

/**
 * Maps a Supabase auth error to a fixed code. Codes that would reveal whether an account exists are never produced:
 * callers treat "already registered" / "user not found" as success-shaped responses (see actions).
 */
export function mapAuthError(err: unknown): AuthErrorCode {
  const e = (err || {}) as ErrLike;
  const code = (e.code || "").toLowerCase();
  const msg = (e.message || "").toLowerCase();
  // AUTH-1 2b-2: Supabase rejects a missing / invalid Turnstile token before it looks at the account → reveals nothing
  if (code.includes("captcha") || msg.includes("captcha")) return "captcha-failed";
  if (e.status === 429 || code.includes("rate_limit") || code === "over_request_rate_limit" || code === "over_email_send_rate_limit" || msg.includes("rate limit") || msg.includes("too many")) return "rate-limited";
  if (code === "invalid_credentials" || msg.includes("invalid login credentials")) return "invalid-credentials";
  if (code === "email_not_confirmed" || msg.includes("email not confirmed")) return "email-not-confirmed";
  // AUTH-HARDEN-1: "Secure password change" on and the session is older than 24 h
  if (code === "reauthentication_needed" || code === "reauthentication_not_valid") return "reauth-needed";
  // AUTH-HARDEN-1: auth-js AuthWeakPasswordError carries reasons ("length" | "characters" | "pwned"); "pwned" = leaked
  if (Array.isArray(e.reasons) && e.reasons.includes("pwned")) return "leaked-password";
  if (code === "weak_password" && (msg.includes("pwned") || msg.includes("leak") || msg.includes("breach"))) return "leaked-password";
  if (code === "weak_password" || msg.includes("password should") || msg.includes("weak password")) return "weak-password";
  if (code === "signup_disabled" || msg.includes("signups not allowed") || msg.includes("signup is disabled")) return "signup-closed";
  if (code === "session_not_found" || code === "session_expired" || msg.includes("auth session missing")) return "session-missing";
  if (code === "validation_failed" || code === "email_address_invalid" || msg.includes("invalid email") || msg.includes("unable to validate email")) return "invalid-email";
  return "generic";
}

/** True for errors that only say "this account exists / does not exist" (must be answered success-shaped). */
export function isAccountExistenceError(err: unknown): boolean {
  const e = (err || {}) as ErrLike;
  const code = (e.code || "").toLowerCase();
  const msg = (e.message || "").toLowerCase();
  return code === "user_already_exists" || code === "email_exists" || code === "user_not_found" || msg.includes("already registered") || msg.includes("user not found") || msg.includes("email not found");
}
