import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sanitizeExpoRef } from "@/lib/expo/config";

/**
 * FEEDBACK-1 (architect 2026-12-04, no Turnstile): the /expo scene 8 feedback submit, as a PURE core with injected
 * dependencies (cookies, clock, IP, session user, store, env) so every rule is tested offline (scripts/test_feedback1.cjs).
 * The server action (app/(site)/expo/actions.ts) only wires the real dependencies. Replacements for Turnstile, all
 * enforced HERE on the server:
 *   - honeypot field `website`: non-empty → the normal thank-you, nothing stored
 *   - minimum time: a server-signed timestamp cookie set when scene 8 shows (beginExpoFeedback); submit < 5 s later,
 *     a missing / forged / stale (> 2 h) stamp → refused
 *   - rate limits (service-role counts): per device 3 / 10 min and 10 / 24 h (primary: campus Wi-Fi shares one IP),
 *     per IP 60 / 10 min (abuse cap), per source 500 / 24 h (global cap)
 *   - strict allowlists for every enum; comment trimmed, ≤ 500 chars; ref ^[a-z0-9_-]{1,32}$ or dropped
 *   - a REAL service-role client: if the admin client would fall back to the anon key, refuse (generic error) and log a
 *     one-line reason with no values (BACKLOG ADMIN-CLIENT-SILENT-FALLBACK)
 * user_id comes from the server session only; the device id from an httpOnly cookie only — never from the payload.
 * Client messages are generic; logs carry no secret, hash or row data.
 */

export const EXPO_FEEDBACK_SOURCE = "ainexus-2026";
export const VISITOR_ROLES = ["STUDENT", "FACULTY", "JUDGE", "INDUSTRY", "ASPIRANT"] as const;
export const LIKED = ["LEARNING_LOOP", "EXAM_ENGINE", "RESPONSIBLE_AI", "GAMIFICATION", "DESIGN"] as const;
export const WOULD_USE = ["YES", "MAYBE", "NO"] as const;
export const COMMENT_MAX = 500;
export const HONEYPOT_FIELD = "website";

export const DEVICE_COOKIE = "cl_dev";
export const STAMP_COOKIE = "cl_fb_t";
export const EXPO_COOKIE_PATH = "/expo";
export const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
export const STAMP_MAX_AGE_S = 60 * 60 * 2;
export const MIN_FILL_MS = 5000;

export const LIMITS = {
  deviceTenMin: 3,
  deviceDay: 10,
  ipTenMin: 60,
  sourceDay: 500,
} as const;
export const TEN_MIN_MS = 10 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type VisitorRole = (typeof VISITOR_ROLES)[number];
export type Liked = (typeof LIKED)[number];
export type WouldUse = (typeof WOULD_USE)[number];

export interface FeedbackFields {
  visitor_role: VisitorRole;
  rating: number;
  liked: Liked | null;
  would_use: WouldUse;
  comment: string | null;
}

export interface FeedbackRow extends FeedbackFields {
  source: typeof EXPO_FEEDBACK_SOURCE;
  ref: string | null;
  user_id: string | null;
  device_hash: string;
  ip_hash: string;
}

export const MESSAGES = {
  thanks: "Thank you! Your feedback reached the team.",
  invalid: "Please choose who you are, a rating and an answer to “Would you use it?”.",
  tooFast: "That was quick! Take a few seconds to look at your answers, then send again.",
  device: "You have already sent feedback from this phone. Thank you!",
  busy: "We are getting a lot of feedback right now. Please try again in a few minutes.",
  closed: "Feedback for today is full. Please talk to our presenters at the table.",
  error: "Something went wrong. Please try again, or talk to our presenters at the table.",
} as const;

export type SubmitResult = { ok: true; message: string } | { ok: false; message: string };

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null);

/** strict payload check: only the known fields are read; unknown fields (user_id, device ids, hashes …) are ignored */
export function validateFeedback(input: Record<string, unknown>): FeedbackFields | null {
  const visitor_role = oneOf(VISITOR_ROLES, input.visitor_role);
  const would_use = oneOf(WOULD_USE, input.would_use);
  const ratingRaw = input.rating;
  const rating = typeof ratingRaw === "string" && /^[1-5]$/.test(ratingRaw) ? Number(ratingRaw) : typeof ratingRaw === "number" && Number.isInteger(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5 ? ratingRaw : null;
  const likedRaw = input.liked;
  const liked = likedRaw === undefined || likedRaw === null || likedRaw === "" ? null : oneOf(LIKED, likedRaw);
  if (!visitor_role || !would_use || rating === null) return null;
  if (likedRaw !== undefined && likedRaw !== null && likedRaw !== "" && liked === null) return null;
  const c = input.comment;
  if (c !== undefined && c !== null && typeof c !== "string") return null;
  const trimmed = typeof c === "string" ? c.trim() : "";
  if (trimmed.length > COMMENT_MAX) return null;
  return { visitor_role, rating, liked, would_use, comment: trimmed.length ? trimmed : null };
}

export const sha256hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const DEVICE_ID = /^[0-9a-f]{32}$/;
export const isDeviceId = (v: unknown): v is string => typeof v === "string" && DEVICE_ID.test(v);
export const newDeviceId = () => randomBytes(16).toString("hex");
export const deviceHash = (deviceId: string, salt: string) => sha256hex(`device:${deviceId}:${salt}`);
/** the IP with a salt that rotates daily (UTC day): the same visitor cannot be linked across days; the raw IP is never kept */
export const ipHash = (ip: string, salt: string, now: Date) => sha256hex(`ip:${ip}:${salt}:${now.toISOString().slice(0, 10)}`);

/** salts: server env only, ≥ 32 chars each, and different from each other */
export function expoSalts(env: NodeJS.ProcessEnv): { device: string; ip: string } | null {
  const device = (env.EXPO_DEVICE_SALT ?? "").trim();
  const ip = (env.EXPO_IP_SALT ?? "").trim();
  if (device.length < 32 || ip.length < 32 || device === ip) return null;
  return { device, ip };
}

/** server-signed "scene 8 shown at" stamp: `<ms>.<hmac>` keyed by the device salt */
export function signStamp(ms: number, key: string): string {
  return `${ms}.${createHmac("sha256", `stamp:${key}`).update(String(ms)).digest("hex")}`;
}
export function stampAgeMs(value: unknown, key: string, nowMs: number): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{13})\.([0-9a-f]{64})$/.exec(value);
  if (!m) return null;
  const want = Buffer.from(signStamp(Number(m[1]), key).split(".")[1], "hex");
  const got = Buffer.from(m[2], "hex");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const age = nowMs - Number(m[1]);
  return age >= 0 && age <= STAMP_MAX_AGE_S * 1000 ? age : null;
}

/** the service-role key is real: an `sb_secret_` key, or a JWT whose role claim is service_role — never the anon key */
export function hasRealServiceRole(env: NodeJS.ProcessEnv): boolean {
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!key) return false;
  const anon = [env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, env.NEXT_PUBLIC_SUPABASE_ANON_KEY].map((k) => (k ?? "").trim()).filter(Boolean);
  if (anon.includes(key)) return false;
  if (key.startsWith("sb_secret_")) return true;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

export interface RateCounts {
  deviceTenMin: number;
  deviceDay: number;
  ipTenMin: number;
  sourceDay: number;
}
/** the next row is allowed only while every count is BELOW its limit; device first (the primary key) */
export function rateDecision(c: RateCounts): "ok" | "device" | "ip" | "source" {
  if (c.sourceDay >= LIMITS.sourceDay) return "source";
  if (c.deviceTenMin >= LIMITS.deviceTenMin || c.deviceDay >= LIMITS.deviceDay) return "device";
  if (c.ipTenMin >= LIMITS.ipTenMin) return "ip";
  return "ok";
}

export interface CookieJar {
  get(name: string): string | undefined;
  set(name: string, value: string, opts: { httpOnly: true; secure: boolean; sameSite: "lax"; path: string; maxAge: number }): void;
}
export interface FeedbackStore {
  count(column: "device_hash" | "ip_hash" | "source", value: string, sinceIso: string): Promise<number>;
  insert(row: FeedbackRow): Promise<void>;
}
export interface SubmitDeps {
  env: NodeJS.ProcessEnv;
  now: () => Date;
  cookies: CookieJar;
  ip: string;
  userId: () => Promise<string | null>;
  store: () => FeedbackStore;
  log: (reason: string) => void;
}

export function cookieOpts(env: NodeJS.ProcessEnv, maxAge: number) {
  return { httpOnly: true as const, secure: env.NODE_ENV === "production", sameSite: "lax" as const, path: EXPO_COOKIE_PATH, maxAge };
}

/** FEEDBACK-1 is switched on only by EXPO_FEEDBACK_ENABLED === "true" (after 156 is applied and production runs this code) */
export function isExpoFeedbackEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.EXPO_FEEDBACK_ENABLED === "true";
}

/** the form is shown only when every server precondition holds (flag, salts, a real service-role key) */
export function expoFeedbackFormReady(env: NodeJS.ProcessEnv): boolean {
  return isExpoFeedbackEnabled(env) && expoSalts(env) !== null && hasRealServiceRole(env);
}

/** scene 8 became visible: stamp the time (httpOnly cookie, signed). Never fails loudly. */
export function beginFeedback(deps: Pick<SubmitDeps, "env" | "now" | "cookies">): void {
  const salts = expoSalts(deps.env);
  if (!isExpoFeedbackEnabled(deps.env) || !salts) return;
  deps.cookies.set(STAMP_COOKIE, signStamp(deps.now().getTime(), salts.device), cookieOpts(deps.env, STAMP_MAX_AGE_S));
}

export async function handleExpoFeedback(input: Record<string, unknown>, deps: SubmitDeps): Promise<SubmitResult> {
  try {
    if (!isExpoFeedbackEnabled(deps.env)) return { ok: false, message: MESSAGES.error };
    // honeypot: a bot filled the hidden field → look successful, store nothing
    const pot = input[HONEYPOT_FIELD];
    if (pot !== undefined && pot !== null && pot !== "") return { ok: true, message: MESSAGES.thanks };

    const salts = expoSalts(deps.env);
    if (!salts) {
      deps.log("expo feedback refused: salts not configured");
      return { ok: false, message: MESSAGES.error };
    }
    const now = deps.now();
    const age = stampAgeMs(deps.cookies.get(STAMP_COOKIE), salts.device, now.getTime());
    if (age === null || age < MIN_FILL_MS) return { ok: false, message: MESSAGES.tooFast };

    const fields = validateFeedback(input);
    if (!fields) return { ok: false, message: MESSAGES.invalid };
    const ref = sanitizeExpoRef(input.ref);

    if (!hasRealServiceRole(deps.env)) {
      deps.log("expo feedback refused: no service-role key (admin client would fall back to anon)");
      return { ok: false, message: MESSAGES.error };
    }

    let deviceId = deps.cookies.get(DEVICE_COOKIE);
    if (!isDeviceId(deviceId)) {
      deviceId = newDeviceId();
      deps.cookies.set(DEVICE_COOKIE, deviceId, cookieOpts(deps.env, DEVICE_COOKIE_MAX_AGE));
    }
    const dHash = deviceHash(deviceId, salts.device);
    const iHash = ipHash(deps.ip || "unknown", salts.ip, now);

    const store = deps.store();
    const tenMin = new Date(now.getTime() - TEN_MIN_MS).toISOString();
    const day = new Date(now.getTime() - DAY_MS).toISOString();
    const [deviceTenMin, deviceDay, ipTenMin, sourceDay] = await Promise.all([
      store.count("device_hash", dHash, tenMin),
      store.count("device_hash", dHash, day),
      store.count("ip_hash", iHash, tenMin),
      store.count("source", EXPO_FEEDBACK_SOURCE, day),
    ]);
    const rate = rateDecision({ deviceTenMin, deviceDay, ipTenMin, sourceDay });
    if (rate === "device") return { ok: false, message: MESSAGES.device };
    if (rate === "ip") return { ok: false, message: MESSAGES.busy };
    if (rate === "source") return { ok: false, message: MESSAGES.closed };

    const user_id = await deps.userId().catch(() => null);
    await store.insert({ source: EXPO_FEEDBACK_SOURCE, ref, ...fields, user_id, device_hash: dHash, ip_hash: iHash });
    return { ok: true, message: MESSAGES.thanks };
  } catch (e) {
    deps.log(`expo feedback failed: ${e instanceof Error && /^[A-Z0-9_]{1,24}$/.test((e as { code?: string }).code ?? "") ? (e as { code?: string }).code : "error"}`);
    return { ok: false, message: MESSAGES.error };
  }
}
