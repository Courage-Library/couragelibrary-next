/**
 * ADMIN-MFA-UX-1 — pure display helpers for /admin/mfa (no I/O, no secrets kept). The MFA logic itself (enrol,
 * challenge, verify, AAL2) is unchanged in components/admin/admin-mfa-panel.tsx.
 * MFA-PAGE-FIX — which screen the page opens on comes from the ACCOUNT's factors (the guard's own auth-server read),
 * not from the session's level alone: see firstMfaScreen.
 */

/** "jane@example.com" → "j•••@example.com" (first letter + domain). Anything unusual → "your account" (never the raw value). */
export function maskEmail(email: string | null | undefined): string {
  const v = (email ?? "").trim();
  const at = v.lastIndexOf("@");
  if (at < 1 || at === v.length - 1) return "your account";
  const domain = v.slice(at + 1);
  if (!/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(domain)) return "your account";
  return `${v[0]}•••@${domain}`;
}

/** a setup key shown in groups of 4 for reading / typing (the clipboard always gets the raw key) */
export function groupKey(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

export const MFA_COPY = {
  wrongCode: "That code didn't work. Codes change every 30 seconds — try the newest one.",
  rateLimited: "Too many tries. Wait a minute, then enter the newest code.",
  expired: "This setup expired. Start again.",
  network: "We couldn't reach the server. Check your connection and try again.",
  startFailed: "We couldn't start the setup. Please try again.",
  factorRemoved: "Your authenticator was removed from this account. Set it up again to keep using the admin studio.",
} as const;

/** a factor as the auth server lists it on the user (only the fields this page reads; anything else is ignored) */
type FactorLike = { id?: unknown; factor_type?: unknown; status?: unknown; created_at?: unknown };

/** The first screen of /admin/mfa. Never carries a secret: a setup key exists only in the browser after enrol. */
export type MfaFirstScreen =
  | { kind: "already" }
  | { kind: "verify"; factorId: string }
  | { kind: "unfinished"; factorId: string }
  | { kind: "install"; removed: boolean };

/**
 * MFA-PAGE-FIX — pure: the account's factors (user.factors from the auth server; the field is absent when there are
 * none) + the session's level → the first screen.
 *   a verified TOTP factor:  AAL2 → "already"; otherwise → "verify" (the return code screen)
 *   no verified one, an unconfirmed TOTP factor (enrolled, never confirmed with a code) → "unfinished" (the newest)
 *   none at all → "install"; `removed` when the session is still AAL2 although no verified factor exists any more (the
 *   factor was deleted after this session verified — the session level alone said "already verified": issue 1, 21 Dec)
 * The session level never decides "already" on its own. Odd input (not an array, bad entries) counts as no factor.
 */
export function firstMfaScreen(factors: unknown, aal: string | null | undefined): MfaFirstScreen {
  const list: FactorLike[] = Array.isArray(factors) ? factors.filter((f): f is FactorLike => !!f && typeof f === "object" && typeof f.id === "string" && f.id.length > 0) : [];
  const totp = list.filter((f) => f.factor_type === "totp");
  const verified = totp.find((f) => f.status === "verified");
  if (verified) return aal === "aal2" ? { kind: "already" } : { kind: "verify", factorId: verified.id as string };
  const unfinished = totp
    .filter((f) => f.status === "unverified")
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0];
  if (unfinished) return { kind: "unfinished", factorId: unfinished.id as string };
  const anyVerified = list.some((f) => f.status === "verified");
  return { kind: "install", removed: aal === "aal2" && !anyVerified };
}

export type MfaErrorKind = "wrong-code" | "rate-limited" | "expired" | "network";

/** Supabase AuthError (code / status / name) → one plain-words kind. Unknown → "wrong-code" (the safe, common case). */
export function mfaErrorKind(err: { code?: unknown; status?: unknown; name?: unknown } | null | undefined): MfaErrorKind {
  const code = typeof err?.code === "string" ? err.code : "";
  const name = typeof err?.name === "string" ? err.name : "";
  if (err?.status === 429 || /rate_limit/.test(code)) return "rate-limited";
  if (/mfa_factor_not_found|mfa_challenge_expired|mfa_factor_name_conflict/.test(code)) return "expired";
  if (/RetryableFetch|FetchError/.test(name) || err?.status === 0) return "network";
  return "wrong-code";
}

export function mfaErrorMessage(kind: MfaErrorKind): string {
  return kind === "rate-limited" ? MFA_COPY.rateLimited : kind === "expired" ? MFA_COPY.expired : kind === "network" ? MFA_COPY.network : MFA_COPY.wrongCode;
}
