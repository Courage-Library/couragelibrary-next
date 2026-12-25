/**
 * EMAIL-OTP (owner 24 Dec 2026, docs/ops/EMAIL_OTP_STEP0.md): the 6-digit e-mail code for sign-up confirmation and
 * password reset. Pure module (client + server): fixed limits, the owner's texts, the e-mail mask, the code shape and
 * the error mapping. The code itself never goes into a URL, a log line or an error message.
 */

/** Owner sets Email OTP length 6 and expiry 600 s in Supabase at release (Step 0 §6 step 2). */
export const OTP_LENGTH = 6;
export const OTP_TTL_SECONDS = 600;
/** Owner decision 1: the first resend at 60 s, then every 60 s (Supabase's per-user minimum interval). */
export const OTP_RESEND_SECONDS = 60;

export type OtpKind = "signup" | "recovery";
/** fixture screenshots only (app/(site)/dev/auth-fixture): the code screen without any sign-up or e-mail */
export type CodePreview = {
  email: string;
  digits?: string;
  error?: "wrong" | "expired" | "too-many-tries";
  secondsLeft?: number;
};
export type OtpErrorCode = "wrong" | "expired" | "too-many-tries" | "rate-limited" | "captcha-failed" | "generic";

/** Owner-approved texts (error style B); "too many attempts" is the shared one (decision 2: no "5 per hour" claim). */
export const OTP_TEXT = {
  title: "Enter the code",
  sent: (masked: string) => `We sent a 6-digit code to ${masked}.`,
  expiry: "The code works for 10 minutes.",
  submit: "Continue",
  checking: "Checking…",
  resendIn: (s: number) => `Send a new code in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`,
  resend: "Send a new code",
  resending: "Sending…",
  resent: "We sent a new code. It replaces the old one.",
  changeEmail: "Wrong e-mail? Change it",
  spam: "Can't find it? Check your spam or promotions folder.",
  openGmail: "Open Gmail",
  openOutlook: "Open Outlook",
  haveAccount: "Already have an account?",
  errors: {
    wrong: "That code isn't right. Check the e-mail and try again.",
    expired: "This code has expired.",
    // OTP-ATTEMPT-LIMIT (owner 25 Dec 2026): after 5 tries of one code, the same for every address
    "too-many-tries": "Too many tries. Send a new code.",
    "rate-limited": "Too many attempts. Please wait a few minutes and try again.",
    "captcha-failed": "We couldn't complete the security check. Please try again.",
    generic: "Something went wrong. Please try again.",
    incomplete: "Enter the 6-digit code",
  },
} as const;

/** Only six digits, nothing else (checked before Supabase is called). */
export function isOtpShape(token: unknown): token is string {
  return typeof token === "string" && new RegExp(`^\\d{${OTP_LENGTH}}$`).test(token);
}

/** Keeps the digits of a typed or pasted value, at most OTP_LENGTH ("123 456" → "123456"). */
export function otpDigits(value: string): string {
  return value.replace(/\D/g, "").slice(0, OTP_LENGTH);
}

/**
 * One change in box `index` (typed, pasted or autofilled): the new code and the box that gets focus. Digits never leave
 * a gap (a box past the first empty one fills the first empty one); an empty change deletes that box's digit.
 */
export function applyTyping(digits: string, index: number, raw: string): { digits: string; focus: number } {
  const typed = otpDigits(raw);
  if (!typed) return { digits: digits.slice(0, index) + digits.slice(index + 1), focus: Math.min(index, OTP_LENGTH - 1) };
  const at = Math.min(index, digits.length);
  const next = (digits.slice(0, at) + typed + digits.slice(at + typed.length)).slice(0, OTP_LENGTH);
  return { digits: next, focus: Math.min(at + typed.length, OTP_LENGTH - 1) };
}

/** Backspace in an EMPTY box `index` deletes the digit before it and moves there (null: nothing to do) */
export function applyBackspace(digits: string, index: number): { digits: string; focus: number } | null {
  if (digits[index] || index < 1) return null;
  const at = Math.min(index, digits.length);
  return { digits: digits.slice(0, at - 1) + digits.slice(at), focus: at - 1 };
}

/** "student@example.com" → "st•••••@example.com": enough to spot a typo, not the whole address on a shared screen. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "your e-mail";
  const local = email.slice(0, at);
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}${"•".repeat(Math.max(1, Math.min(local.length - keep, 6)))}${email.slice(at)}`;
}

/**
 * Maps Supabase's verifyOtp error to a fixed code. Supabase answers a wrong AND an expired code the same way
 * (403 otp_expired, "Token has expired or is invalid"), so the screen decides by the time the code was sent: past the
 * 10-minute expiry it is "expired" (offer a new code), before that "wrong".
 */
export function mapVerifyError(err: unknown, sentAtMs: number | null, nowMs: number): OtpErrorCode {
  const e = (err || {}) as { code?: string; status?: number; message?: string };
  const code = String(e.code || "").toLowerCase();
  const msg = String(e.message || "").toLowerCase();
  if (e.status === 429 || code.includes("rate_limit") || msg.includes("rate limit") || msg.includes("too many")) return "rate-limited";
  if (code === "otp_expired" || code === "otp_disabled" || msg.includes("expired or is invalid") || msg.includes("invalid otp") || e.status === 403) {
    return sentAtMs !== null && nowMs - sentAtMs > OTP_TTL_SECONDS * 1000 ? "expired" : "wrong";
  }
  return "generic";
}

/** Gmail / Outlook web inboxes (the brief's "Open Gmail / Outlook" links; no address or code in them). */
export const MAIL_LINKS = {
  gmail: "https://mail.google.com/mail/u/0/#inbox",
  outlook: "https://outlook.live.com/mail/0/",
} as const;
