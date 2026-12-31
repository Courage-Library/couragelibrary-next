"use server";

import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { UserProfileService } from "@/services/user-profile.service";
import { getAppEnv } from "@/config/env";
import { AUTH_ERRORS, isAccountExistenceError, isPlausibleEmail, mapAuthError } from "@/lib/auth/messages";
import { CAPTCHA_FIELD, checkCaptchaToken } from "@/lib/auth/captcha";
import { postLoginTarget } from "@/lib/onboarding/server";
import { OTP_TEXT, isOtpShape, mapVerifyError, type OtpErrorCode, type OtpKind } from "@/lib/auth/otp";
import { codeAttempt, codeKey, counterSecret, emailAllowed, ipAllowed, isSendOutage, resetAfterSend } from "@/lib/auth/otp-attempts";

/**
 * EMAIL-OTP (owner 24 Dec 2026): the code screen's two server actions.
 * - verifyCodeAction: six digits only (checked BEFORE Supabase), verifyOtp with type "email" (sign-up) or "recovery"
 *   (reset). Success does what /auth/confirm does after a link: sign-up → ensureProfile + postLoginTarget (onboarding
 *   once, else the dashboard); reset → /auth/update-password. The form leaves with a FULL page load (code "signed-in").
 * - resendCodeAction: sign-up → resend({ type: "signup" }); reset → resetPasswordForEmail again. Both carry the
 *   Turnstile token. The answer is the same for every address (anti-enumeration): only "too many" and a failed security
 *   check are told apart, as on the forms.
 * The code, the e-mail and Supabase's text never reach a log or the client; the server log keeps code / status / name.
 * OTP-ATTEMPT-LIMIT (owner 25 Dec 2026, 186): every check claims one of 5 tries of that code first (after 5: "Too many
 * tries. Send a new code."), and both actions stay under a per-IP cap (lib/auth/otp-attempts.ts). FAIL CLOSED: without
 * the counter key, or when the counter cannot answer, both refuse with the generic error before Supabase is asked.
 * AUTH-FRAME-1 (owner OK 26 Dec 2026, owner bug prod 2c15077): a verified RECOVERY code always lands on
 * /auth/update-password by a SERVER redirect from this action — never /dashboard. (Before: the session cookie made Next
 * re-render the forgot page, whose signed-in guard sent the student to /dashboard before the screen could leave, so the
 * new password was never set.) Sign-up keeps its answer: the safe target (onboarding once, else the dashboard).
 * AUTH-RESIL (owner D5 + D6, 31 Dec 2026): both actions also stay under a per-e-mail cap (an HMAC of the address; checks
 * 10 / 60 s, sends 3 / 60 s) next to the looser per-IP one. A resend that failed before Supabase saw the address
 * (network / timeout / 502 / 503) answers "send-failed", the same for every address, and does not start the count again;
 * a 500 / 504 stays success-shaped. A code check is never refunded.
 */

export interface OtpState {
  error?: string;
  code?: OtpErrorCode | "send-failed" | "signed-in" | "resent";
  /** with "signed-in": the safe same-site path the screen leaves for */
  to?: string;
  /** with "resent": when the new code was sent (ms), for the expiry and the next resend */
  sentAt?: number;
}

const fail = (code: OtpErrorCode): OtpState => ({
  error: OTP_TEXT.errors[code],
  code,
});
const logOtpError = (where: string, err: unknown) => {
  const e = (err || {}) as { code?: string; status?: number; name?: string };
  console.error(`[auth] ${where} failed`, { code: e.code ?? null, status: e.status ?? null, name: e.name ?? null });
};
const kindOf = (v: FormDataEntryValue | null): OtpKind | null => (v === "signup" || v === "recovery" ? v : null);

function confirmUrl(next: string): string {
  const u = new URL("/auth/confirm", getAppEnv().siteUrl);
  u.searchParams.set("next", next);
  return u.toString();
}

export async function verifyCodeAction(prevState: OtpState | null, formData: FormData): Promise<OtpState> {
  const email = formData.get("email");
  const token = formData.get("token");
  const kind = kindOf(formData.get("kind"));
  const sentAtRaw = Number(formData.get("sentAt"));
  const sentAt = Number.isFinite(sentAtRaw) && sentAtRaw > 0 ? sentAtRaw : null;
  if (!kind || !isPlausibleEmail(email)) return fail("generic");
  if (!isOtpShape(token)) return fail("wrong");
  const secret = counterSecret();
  if (!secret) {
    console.error("[auth] otp-counter key missing", { where: "verify" });
    return fail("generic");
  }
  if (!(await ipAllowed("verify", secret))) return fail("too-many-tries");
  if (!(await emailAllowed("verifyEmail", secret, email as string))) return fail("too-many-tries");
  const key = codeKey(secret, kind, email as string);
  const claim = await codeAttempt("claim", key);
  if (claim === "error") return fail("generic");
  if (claim === "blocked") return fail("too-many-tries");

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: email as string,
    token,
    type: kind === "signup" ? "email" : "recovery",
  });
  if (error || !data?.session || !data.user) {
    const code = mapVerifyError(error, sentAt, Date.now());
    if (code === "generic") logOtpError("verify-code", error);
    return fail(code);
  }
  await codeAttempt("clear", key);
  if (kind === "recovery") redirect("/auth/update-password");
  await UserProfileService.ensureProfile(data.user);
  return { code: "signed-in", to: await postLoginTarget(supabase, "/dashboard") };
}

export async function resendCodeAction(prevState: OtpState | null, formData: FormData): Promise<OtpState> {
  const email = formData.get("email");
  const kind = kindOf(formData.get("kind"));
  if (!kind || !isPlausibleEmail(email)) return fail("generic");
  const secret = counterSecret();
  if (!secret) {
    console.error("[auth] otp-counter key missing", { where: "resend" });
    return fail("generic");
  }
  const captcha = checkCaptchaToken(formData.get(CAPTCHA_FIELD));
  if (!captcha.ok) return fail("captcha-failed");
  if (!(await ipAllowed("send", secret))) return fail("rate-limited");
  if (!(await emailAllowed("sendEmail", secret, email as string))) return fail("rate-limited");

  const supabase = await createServerSupabaseClient();
  const captchaOpt = captcha.token ? { captchaToken: captcha.token } : {};
  const { error } =
    kind === "signup"
      ? await supabase.auth.resend({
          type: "signup",
          email: email as string,
          options: { emailRedirectTo: confirmUrl("/dashboard"), ...captchaOpt },
        })
      : await supabase.auth.resetPasswordForEmail(email as string, {
          redirectTo: confirmUrl("/auth/update-password"),
          ...captchaOpt,
        });
  // AUTH-RESIL (D5): Supabase never saw the address → the same "couldn't send" for every address; no new code, no reset
  if (error && isSendOutage(error)) {
    logOtpError("resend-code-unreachable", error);
    return { error: AUTH_ERRORS["send-failed"], code: "send-failed" };
  }
  if (error && !isAccountExistenceError(error)) {
    const code = mapAuthError(error);
    if (code === "rate-limited" || code === "captcha-failed") return fail(code);
    logOtpError("resend-code", error);
    // infrastructure trouble: still success-shaped, so the answer never depends on the address
  }
  // a new code: its 5 tries start again (whenever the answer is "resent", so the count never depends on the address)
  await resetAfterSend(kind, email as string);
  return { code: "resent", sentAt: Date.now() };
}
