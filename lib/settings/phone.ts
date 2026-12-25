/**
 * ONBOARD-FIX-1 Part B (migration 187; owner 25 + 26 Dec 2026) — the optional phone number in Settings › Account.
 * Indian mobile numbers only, stored as "+91" + 10 digits starting 6–9 (the same rule as the database CHECK). Not
 * verified (the row says so). Own row only: never in a public profile, leaderboard or view (gate ONBOARD-FIX-1-B-LIVE
 * B-3). Live only with the v2 legal text (LEGAL_V2_DATE, lib/legal/legal-version.ts). WhatsApp reminders do not exist yet
 * and will need their own opt-in (backlog WHATSAPP-OPT-IN): a saved number is never consent to WhatsApp messages.
 * Pure: the popup, the server action and the offline gate use the same rules.
 */
export const PHONE_RX = /^\+91[6-9][0-9]{9}$/;
export const PHONE_INPUT_MAX = 20;

/** what a student types → "+91XXXXXXXXXX" or null. Spaces, dashes, dots and brackets are ignored; "+91", "91" or "0"
 *  in front of the 10 digits are accepted. Anything else (another country, letters, a wrong length) → null. */
export function normalisePhone(input: unknown): string | null {
  if (typeof input !== "string" || input.length === 0 || input.length > PHONE_INPUT_MAX) return null;
  const t = input.trim().replace(/[\s\-.()]/g, "");
  let digits: string | null = null;
  if (/^\+91[0-9]{10}$/.test(t)) digits = t.slice(3);
  else if (/^91[0-9]{10}$/.test(t)) digits = t.slice(2);
  else if (/^0[0-9]{10}$/.test(t)) digits = t.slice(1);
  else if (/^[0-9]{10}$/.test(t)) digits = t;
  const out = digits ? `+91${digits}` : null;
  return out && PHONE_RX.test(out) ? out : null;
}

/** "+91" + 10 digits → "+91 98765 43210" (the student's own number, on their own Settings page only) */
export function formatPhone(p: string): string {
  return PHONE_RX.test(p) ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p;
}
