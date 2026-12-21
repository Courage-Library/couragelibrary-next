/**
 * EXPO-1 (AI NEXUS 2026, LPU, Mon 7 Dec 2026): server-side config for the /expo "Courage Story" page. Pure and
 * runtime-agnostic (server page, offline tests). Every value is a SERVER env var (no NEXT_PUBLIC_): the owner sets them
 * in Cloudflare after production runs this code (DEPLOY-BEFORE-ACTIVATE). A missing or malformed value never breaks the
 * page — it falls back to the safe default named on each reader. Gated by scripts/test_expo1.cjs.
 */

/** the QR codes carry ?ref=ainexus; the WhatsApp share carries ?ref=share. Same pattern as visitor_feedback.ref. */
export const EXPO_REF_PATTERN = /^[a-z0-9_-]{1,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** the ?ref value when it matches the pattern exactly (no trimming, no case folding), else null */
export function sanitizeExpoRef(value: unknown): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" && EXPO_REF_PATTERN.test(v) ? v : null;
}

/** EXPO_CHALLENGE_MOCK_ID: the owner's 5-question Challenge mock (a UUID), or null → "Start the Challenge" opens /mock-tests */
export function expoChallengeMockId(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = (env.EXPO_CHALLENGE_MOCK_ID ?? "").trim();
  return UUID.test(v) ? v.toLowerCase() : null;
}

export function expoChallengeHref(mockId: string | null): string {
  return mockId ? `/mock-tests/${mockId}` : "/mock-tests";
}

/** EXPO_FEEDBACK_FALLBACK_URL: an https URL (≤ 500 chars, no credentials), or null → scene 8 shows no external button */
export function expoFeedbackFallbackUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = (env.EXPO_FEEDBACK_FALLBACK_URL ?? "").trim();
  if (!v || v.length > 500) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** what scene 8 shows: the in-page form (FEEDBACK-1, only when the server says it is ready), else the fallback link */
export type ExpoFeedbackMode = { kind: "form" } | { kind: "fallback"; url: string } | { kind: "share-only" };

export function expoFeedbackMode(env: NodeJS.ProcessEnv = process.env, formReady = false): ExpoFeedbackMode {
  if (formReady) return { kind: "form" };
  const url = expoFeedbackFallbackUrl(env);
  return url ? { kind: "fallback", url } : { kind: "share-only" };
}

export const EXPO_SHARE_URL = "https://couragelibrary.in/expo?ref=share";

/** EXPO-2: the refs printed or shared for the expo (all match EXPO_REF_PATTERN; any other well-formed ref is still kept) */
export const EXPO_KNOWN_REFS = ["ainexus", "booth", "share"] as const;

/** EXPO-2 §1: ?mode=kiosk (exactly) turns on the table-laptop mode — auto-advance, loop, QR shown */
export function isExpoKiosk(value: unknown): boolean {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "kiosk";
}
