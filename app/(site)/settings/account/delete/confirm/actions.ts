"use server";

import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { CAPTCHA_FIELD, checkCaptchaToken, isCaptchaError } from "@/lib/auth/captcha";
import { getSessionState, isTransientAuthError } from "@/lib/auth/session-state";
import { isGoogleSignInEnabled } from "@/lib/auth/google-flag";
import { consumeNonce } from "@/lib/auth/google-nonce";
import { isWellFormedIdToken } from "@/lib/auth/google-signin";
import { PENDING_PATH, UNDERSTOOD_FIELD, deleteFail, isAccountDeletionEnabled, type DeleteState } from "@/lib/privacy/account-deletion";
import { requestDeletion } from "@/services/account-deletion.service";
import { SURVEY_FIELD, parseSurveyField, type SurveyPayload } from "@/lib/settings/delete-survey";

/**
 * PRIVACY-1 Phase A, screen 3 (mockup 127): "Confirm it's you". The account is checked AGAIN with a fresh sign-in
 * (owner decision 4: Google or password; no e-mail codes), on the SAME server client, and only then asked to delete:
 *   - password: the e-mail comes from the signed-in session (never from the form), so only this account can be checked
 *   - Google: the ID token's subject must be this account's Google identity BEFORE it is exchanged (a different Google
 *     account is refused without signing anyone in or creating an account); after the exchange the user id must match
 * fn_request_account_deletion then checks the session's sign-in time itself (≤ 10 minutes, a first-factor method), so
 * these actions cannot be skipped by calling the database directly. On success the database has already ended every
 * session; this only clears the cookies and shows the pending screen. Errors are fixed codes; nothing is logged but
 * classification fields.
 * ONBOARD-FIX-1 Part B (188): the optional survey answers arrive as ONE field, are checked against the fixed codes
 * (anything else is dropped, never an error) and go to the database only with the request itself.
 */

async function currentUser(supabase: AppSupabaseClient): Promise<User | null> {
  const session = await getSessionState(supabase);
  return session.state === "user" ? session.user : null;
}

async function finish(supabase: AppSupabaseClient, survey: SurveyPayload | null): Promise<DeleteState> {
  const r = await requestDeletion(supabase, survey);
  if (r.code === "PENDING" || r.code === "ALREADY_PENDING") {
    // the database removed every session (all devices); this clears this browser's cookies
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    redirect(`${PENDING_PATH}?until=${encodeURIComponent((r.eraseAfter as Date).toISOString())}`);
  }
  if (r.code === "REAUTH_REQUIRED") return deleteFail("reauth-required");
  if (r.code === "NOT_CONFIRMED") return deleteFail("not-confirmed");
  if (r.code === "BLOCKED") return deleteFail("blocked");
  return deleteFail("unavailable");
}

export async function confirmDeleteWithPasswordAction(_prev: DeleteState | null, formData: FormData): Promise<DeleteState> {
  if (!isAccountDeletionEnabled()) return deleteFail("unavailable");
  if (formData.get(UNDERSTOOD_FIELD) !== "1") return deleteFail("not-confirmed");
  const password = formData.get("password");
  if (typeof password !== "string" || password.length === 0 || password.length > 1024) return deleteFail("wrong-password");
  const captcha = checkCaptchaToken(formData.get(CAPTCHA_FIELD));
  if (!captcha.ok) return deleteFail(captcha.code);

  const supabase = await createServerSupabaseClient();
  const user = await currentUser(supabase);
  if (!user) redirect("/auth/login");
  if (!user.email) return deleteFail("wrong-password");

  const { data, error } = await supabase.auth.signInWithPassword({ email: user.email, password, ...(captcha.token ? { options: { captchaToken: captcha.token } } : {}) });
  if (error) {
    logFailure("password", error);
    if (isTransientAuthError(error)) return deleteFail("unavailable");
    if (isCaptchaError(error)) return deleteFail("captcha-failed");
    return deleteFail("wrong-password");
  }
  if (data?.user?.id !== user.id) {
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    return deleteFail("other-account");
  }
  return finish(supabase, parseSurveyField(formData.get(SURVEY_FIELD)));
}

/** the ID token's subject, read WITHOUT trusting it (Supabase verifies the token in signInWithIdToken) */
function tokenSubject(credential: string): string | null {
  try {
    const part = (credential.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as { sub?: unknown };
    return typeof payload.sub === "string" && payload.sub.length > 0 && payload.sub.length <= 255 ? payload.sub : null;
  } catch {
    return null;
  }
}

function isOwnGoogleSubject(user: User, sub: string): boolean {
  return (user.identities ?? []).some((i) => i.provider === "google" && (i.id === sub || (i.identity_data as { sub?: unknown } | undefined)?.sub === sub));
}

/** AUTH-HARDEN-1 (owner decision 2, 2026-12-21), as on every Google sign-in: no Turnstile token here — Supabase never
 *  captcha-checks an ID-token sign-in; Google's signed token, the own-subject check and the single-use nonce are the checks */
export async function confirmDeleteWithGoogleAction(credential: unknown, understood: unknown, survey: unknown = null): Promise<DeleteState> {
  if (!isAccountDeletionEnabled() || !isGoogleSignInEnabled()) return deleteFail("google-failed");
  if (understood !== "1") return deleteFail("not-confirmed");
  if (!isWellFormedIdToken(credential)) return deleteFail("google-failed");

  const supabase = await createServerSupabaseClient();
  const user = await currentUser(supabase);
  if (!user) redirect("/auth/login");
  const sub = tokenSubject(credential);
  // a different Google account: refused before anything is exchanged (no sign-in, no new account)
  if (!sub || !isOwnGoogleSubject(user, sub)) return deleteFail("other-account");
  const nonce = await consumeNonce();
  if (!nonce) return deleteFail("google-failed");

  try {
    const { data, error } = await supabase.auth.signInWithIdToken({ provider: "google", token: credential, nonce });
    if (error || !data?.user) {
      logFailure("google", error);
      return deleteFail(isTransientAuthError(error) ? "unavailable" : "google-failed");
    }
    if (data.user.id !== user.id) {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      return deleteFail("other-account");
    }
  } catch (err) {
    logFailure("google", err);
    return deleteFail("google-failed");
  }
  return finish(supabase, parseSurveyField(survey));
}

function logFailure(kind: "password" | "google", err: unknown) {
  // server log only: classification fields, never the password, token, nonce, message text or any e-mail
  const e = (err || {}) as { code?: string; status?: number; name?: string };
  console.error(`[privacy] delete re-check failed (${kind})`, { code: e.code ?? null, status: e.status ?? null, name: e.name ?? null });
}
