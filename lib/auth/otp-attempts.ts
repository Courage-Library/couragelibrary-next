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
 *   OTP_VERIFY_LIMITER (20 / 60 s) and OTP_SEND_LIMITER (5 / 60 s), keyed on an HMAC of the address.
 * The HMAC key is the dedicated Worker secret OTP_COUNTER_HMAC_KEY (owner sets it; never derived, never logged).
 * FAIL CLOSED: without the key (or with a database error) the code screen's actions refuse with the generic error.
 * Nothing raw leaves this file: no e-mail, IP or key in a call, a log line or a row — only 64-hex HMACs.
 */

export const OTP_COUNTER_SECRET_NAME = "OTP_COUNTER_HMAC_KEY";
export const OTP_MAX_TRIES = 5;
/** at least 32 characters (the owner's steps generate 64 hex characters = 32 random bytes) */
const MIN_SECRET_LENGTH = 32;

export const OTP_LIMITERS = {
  verify: { binding: "OTP_VERIFY_LIMITER", limit: 20, period: 60 },
  send: { binding: "OTP_SEND_LIMITER", limit: 5, period: 60 },
} as const;
export type OtpLimiter = keyof typeof OTP_LIMITERS;

export function counterSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = env[OTP_COUNTER_SECRET_NAME];
  return typeof v === "string" && v.trim().length >= MIN_SECRET_LENGTH ? v.trim() : null;
}

const hmac = (secret: string, label: string, value: string) => createHmac("sha256", secret).update(`${label}\u0000${value}`).digest("hex");

/** the counter key of one code: kind + the address as Supabase matches it (trimmed, lower case) */
export const codeKey = (secret: string, kind: OtpKind, email: string) => hmac(secret, `otp-code\u0000${kind}`, email.trim().toLowerCase());
export const ipKey = (secret: string, ip: string) => hmac(secret, "otp-ip", ip);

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
export async function ipAllowed(which: OtpLimiter, secret: string): Promise<boolean> {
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

/** after a code was sent (or the answer says so): the count of that kind + address starts again. Never changes the answer. */
export async function resetAfterSend(kind: OtpKind, email: string): Promise<void> {
  const secret = counterSecret();
  if (!secret) {
    console.error("[auth] otp-counter key missing", { where: "send" });
    return;
  }
  await codeAttempt("reset", codeKey(secret, kind, email));
}
