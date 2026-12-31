import "server-only";
import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import type { OtpKind } from "@/lib/auth/otp";

/**
 * OTP-ATTEMPT-LIMIT (owner 25 Dec 2026, migration 186, docs/ops/OTP_ATTEMPT_LIMIT_STEP0.md).
 * - Tries per e-mail code: public.fn_otp_attempt (service_role only) counts per HMAC key of kind + address.
 *   "reset" when a code is sent, "claim" before every check (ok up to 5, then blocked), "clear" after a correct code.
 * - Per real IP (Cloudflare sets CF-Connecting-IP; a student cannot forge it): Workers Rate Limiting bindings
 *   OTP_VERIFY_LIMITER and OTP_SEND_LIMITER, keyed on an HMAC of the address.
 * - AUTH-RESIL (owner D6, 31 Dec 2026): per e-mail (strict) AND per IP (looser), so one hostel / college NAT or mobile
 *   CGNAT address no longer locks out everyone behind it. Checks: 10 / 60 s per e-mail (OTP_VERIFY_EMAIL_LIMITER) and
 *   100 / 60 s per IP; sends: 3 / 60 s per e-mail (OTP_SEND_EMAIL_LIMITER) and 30 / 60 s per IP. The e-mail key is an
 *   HMAC of the trimmed, lower-cased address (one key for sign-up and reset codes); the raw address is never stored.
 * The HMAC key is the dedicated Worker secret OTP_COUNTER_HMAC_KEY (owner sets it; never derived, never logged).
 * FAIL CLOSED: without the key (or with a database error) the code screen's actions refuse with the generic error.
 * Nothing raw leaves this file: no e-mail, IP or key in a call, a log line or a row — only 64-hex HMACs.
 * AUTH-RESIL (owner D5, 31 Dec 2026): isSendOutage tells the auth e-mail sends which failures may say "We couldn't send
 * the email right now" — only those that happen before Supabase looks at the address (see below).
 */

export const OTP_COUNTER_SECRET_NAME = "OTP_COUNTER_HMAC_KEY";
export const OTP_MAX_TRIES = 5;
/** at least 32 characters (the owner's steps generate 64 hex characters = 32 random bytes) */
const MIN_SECRET_LENGTH = 32;

export const OTP_LIMITERS = {
  verify: { binding: "OTP_VERIFY_LIMITER", limit: 100, period: 60 },
  send: { binding: "OTP_SEND_LIMITER", limit: 30, period: 60 },
  verifyEmail: { binding: "OTP_VERIFY_EMAIL_LIMITER", limit: 10, period: 60 },
  sendEmail: { binding: "OTP_SEND_EMAIL_LIMITER", limit: 3, period: 60 },
} as const;
export type OtpLimiter = keyof typeof OTP_LIMITERS;
export type OtpIpLimiter = "verify" | "send";
export type OtpEmailLimiter = "verifyEmail" | "sendEmail";

export function counterSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = env[OTP_COUNTER_SECRET_NAME];
  return typeof v === "string" && v.trim().length >= MIN_SECRET_LENGTH ? v.trim() : null;
}

const hmac = (secret: string, label: string, value: string) => createHmac("sha256", secret).update(`${label}\u0000${value}`).digest("hex");

/** the address as Supabase matches it (trimmed, lower case) */
const address = (email: string) => email.trim().toLowerCase();
/** the counter key of one code: kind + the address */
export const codeKey = (secret: string, kind: OtpKind, email: string) => hmac(secret, `otp-code\u0000${kind}`, address(email));
export const ipKey = (secret: string, ip: string) => hmac(secret, "otp-ip", ip);
/** AUTH-RESIL (D6): the per-e-mail limiter key — the address only, one key for sign-up and reset codes */
export const emailKey = (secret: string, email: string) => hmac(secret, "otp-email", address(email));

export type AttemptAnswer = "ok" | "blocked" | "error";

export async function codeAttempt(action: "reset" | "claim" | "clear", key: string): Promise<AttemptAnswer> {
  try {
    const { data, error } = await createAdminServerSupabaseClient().rpc("fn_otp_attempt", { p_key: key, p_action: action });
    if (error) {
      console.error("[auth] otp-counter failed", { action, code: error.code ?? null });
      return "error";
    }
    return data === "ok" || data === "blocked" ? data : "error";
  } catch {
    console.error("[auth] otp-counter failed", { action, code: null });
    return "error";
  }
}

type RateLimitBinding = { limit(opts: { key: string }): Promise<{ success: boolean }> };

async function limiterBinding(name: string): Promise<RateLimitBinding | null | "absent"> {
  // only inside the Worker; local builds, CI and fixtures have no bindings (no IP cap there)
  if (typeof navigator === "undefined" || navigator.userAgent !== "Cloudflare-Workers") return null;
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const b = (getCloudflareContext().env as Record<string, unknown>)[name] as RateLimitBinding | undefined;
  return b && typeof b.limit === "function" ? b : "absent";
}

/** true = under the per-IP cap. In the Worker a missing binding refuses (config error); a limiter outage lets it pass. */
export async function ipAllowed(which: OtpIpLimiter, secret: string): Promise<boolean> {
  const b = await limiterBinding(OTP_LIMITERS[which].binding);
  if (b === null) return true;
  if (b === "absent") {
    console.error("[auth] otp-ip-limit binding missing", { which });
    return false;
  }
  const ip = (await headers()).get("cf-connecting-ip")?.trim() || "unknown";
  try {
    return (await b.limit({ key: ipKey(secret, ip) })).success;
  } catch {
    console.error("[auth] otp-ip-limit failed", { which });
    return true;
  }
}

/**
 * AUTH-RESIL (D6): true = under the per-e-mail cap; the limiter only ever sees the HMAC of the address. The same rules
 * as the IP cap: outside the Worker no cap, a missing binding refuses, a limiter outage lets it pass.
 */
export async function emailAllowed(which: OtpEmailLimiter, secret: string, email: string): Promise<boolean> {
  const b = await limiterBinding(OTP_LIMITERS[which].binding);
  if (b === null) return true;
  if (b === "absent") {
    console.error("[auth] otp-email-limit binding missing", { which });
    return false;
  }
  try {
    return (await b.limit({ key: emailKey(secret, email) })).success;
  } catch {
    console.error("[auth] otp-email-limit failed", { which });
    return true;
  }
}

const SEND_NETWORK = /fetch failed|network|timed? ?out|timeout|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR|socket|aborted/i;

/**
 * AUTH-RESIL (owner D5, 31 Dec 2026): true only when an auth e-mail send failed BEFORE Supabase looked at the address:
 * no network, a timeout, status 0, or the gateway in front of Supabase Auth answered 502 / 503. Only then may the answer
 * be "We couldn't send the email right now", the same for every address. A 500 (Supabase Auth's answer when the mail
 * server fails, given only for an address that has an account) and a 504 (a slow mail send can cause one) keep the
 * neutral "sent" answer: "couldn't send" there would tell whether an account exists. Any other HTTP status came from
 * Supabase after it read the request, so it is not an outage here. No code went out: the caller does not start the
 * code's try count again (and nothing is refunded).
 */
export function isSendOutage(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: unknown; status?: unknown; message?: unknown; cause?: { message?: unknown } | null };
  if (typeof e.status === "number") return e.status === 0 || e.status === 502 || e.status === 503;
  if (e.name === "AuthRetryableFetchError" || e.name === "AbortError" || e.name === "TimeoutError") return true;
  if (typeof e.message === "string" && SEND_NETWORK.test(e.message)) return true;
  return Boolean(e.cause && typeof e.cause.message === "string" && SEND_NETWORK.test(e.cause.message));
}

/** after a code was sent (or the answer says so): the count of that kind + address starts again. Never changes the answer. */
export async function resetAfterSend(kind: OtpKind, email: string): Promise<void> {
  const secret = counterSecret();
  if (!secret) {
    console.error("[auth] otp-counter key missing", { where: "send" });
    return;
  }
  await codeAttempt("reset", codeKey(secret, kind, email));
}
