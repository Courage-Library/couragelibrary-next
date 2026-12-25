/**
 * ONBOARD-FIX-1 Part B (owner 26 Dec 2026, decision 1): the v2 legal text (docs/legal/LEGAL_PAGES_v2.md) and the
 * Settings phone field go live TOGETHER, on one switch: LEGAL_V2_DATE. Empty / anything but a real ISO date = OFF (v1
 * and the phone row "soon"); a real date (YYYY-MM-DD) = ON, shown as v2's "Last updated". The owner sends the student
 * notice e-mail first and sets the date 7 days later (DEPLOY-BEFORE-ACTIVATE: only after production runs this code).
 * Pure and middleware-safe: reads only the variable it is given.
 */
export function legalV2Date(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = (env.LEGAL_V2_DATE ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate() && y >= 2026;
  return real ? v : null;
}

export const isLegalV2Live = (env: NodeJS.ProcessEnv = process.env): boolean => legalV2Date(env) !== null;
