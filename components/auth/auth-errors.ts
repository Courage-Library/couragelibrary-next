/**
 * AUTH-UX-1 (spec §3.7): where an error code from lib/auth/messages.ts is shown. Field errors sit under their field;
 * every other case is form-level (never "this email does not exist" — the codes reveal nothing);
 * the Turnstile codes become the "Quick security check" card; the consent code marks the consent box. Pure.
 * DESIGN-V2-1 P2 (owner 20 Dec 2026, form errors option B): the credentials error sits UNDER the password field (the
 * field gets the red border) instead of a form-level box. It still reveals nothing: the line says the email and password
 * do not match, never which one is wrong.
 */
export type ErrorSlot = "email" | "password" | "confirmPassword" | "consent" | "captcha" | "form";

export function errorSlot(code: string | null | undefined): ErrorSlot {
  switch (code) {
    case "invalid-email":
      return "email";
    case "weak-password":
    case "invalid-credentials":
    case "leaked-password": // AUTH-HARDEN-1
      return "password";
    case "password-mismatch":
      return "confirmPassword";
    case "age-required":
      return "consent";
    case "captcha-required":
    case "captcha-failed":
      return "captcha";
    default:
      return "form";
  }
}

/**
 * DESIGN-V2-1 P2: the fix inside an error line becomes a real link. The words already in the message (lib/auth/messages.ts,
 * unchanged) are wrapped, so the text a screen reader or a smoke reads stays exactly the same. Pure.
 */
const FIX: Record<string, { phrase: string; href: string }> = {
  "invalid-credentials": { phrase: "reset your password", href: "/auth/forgot-password" },
  "session-missing": { phrase: "request a new one", href: "/auth/forgot-password" },
};

export function errorFix(code: string | null | undefined, text: string): { before: string; link: string; href: string; after: string } | null {
  const fix = code ? FIX[code] : undefined;
  if (!fix) return null;
  const at = text.indexOf(fix.phrase);
  if (at < 0) return null;
  return { before: text.slice(0, at), link: fix.phrase, href: fix.href, after: text.slice(at + fix.phrase.length) };
}
