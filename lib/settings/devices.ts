/**
 * SIGNED-IN-DEVICES (owner 26 Dec 2026, docs/ops/SIGNED_IN_DEVICES_STEP0.md; migration 189) — pure helpers for the
 * Signed-in devices card. Shared by the server loader, the server actions and the offline gate.
 *
 * - The raw user agent comes from public.fn_my_sessions() to OUR SERVER only: it is turned into a label here
 *   (deviceLabel, the existing allow-list parser) and dropped. It is never logged and never sent to the browser
 *   (owner decision 6): DeviceRow has no field for it.
 * - Only fixed codes and fixed texts go to the browser, never database text.
 */
import { deviceLabel } from "@/lib/settings/nav";

/** the card shows this many devices (This device first), then "Show N more" (owner decision 4) */
export const DEVICES_SHOWN = 5;

export type DeviceRow = {
  /** the session id: the handle for "Sign out" on the student's OWN rows (it grants nothing without that session's tokens) */
  id: string;
  /** "Chrome on Windows" — never the raw user agent */
  label: string;
  /** "Signed in 12 Dec" (India time) */
  signedIn: string;
  /** "Active now" (this device) / "Active today" / "Active yesterday" / "Active 3 days ago" / "Active over a month ago" */
  lastActive: string;
  current: boolean;
};

export type DevicesView = {
  rows: DeviceRow[];
  /** every live session of the account (the list holds at most 50) */
  total: number;
  /** false for a team member whose session is not AAL2 (owner decision 5): ending other sessions is refused */
  canEndOthers: boolean;
};

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isSessionId = (v: unknown): v is string => typeof v === "string" && UUID_RX.test(v);

const IST = "Asia/Kolkata";
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const dayNumber = (d: Date) => Math.floor(Date.parse(`${dayKey(d)}T00:00:00Z`) / 86_400_000);

/** "Signed in 12 Dec" (this year) / "Signed in 12 Dec 2025" (another year), India time */
export function signedInLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Signed in earlier";
  const sameYear = dayKey(d).slice(0, 4) === dayKey(now).slice(0, 4);
  const text = new Intl.DateTimeFormat("en-GB", { timeZone: IST, day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(d);
  return `Signed in ${text}`;
}

/** approximate last activity, by India calendar day (the time is only as precise as one token lifetime) */
export function lastActiveLabel(iso: string, now: Date, current: boolean): string {
  if (current) return "Active now";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Active earlier";
  const days = dayNumber(now) - dayNumber(d);
  if (days <= 0) return "Active today";
  if (days === 1) return "Active yesterday";
  if (days < 30) return `Active ${days} days ago`;
  return "Active over a month ago";
}

/**
 * Turns the fn_my_sessions() JSON into the view. Anything unexpected → null (the card then shows "This device" only,
 * as before 189). Rows with a malformed id are dropped. The current row always comes first.
 */
export function parseSessions(raw: unknown, now: Date): DevicesView | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.success !== true || !Array.isArray(r.sessions) || typeof r.can_end_others !== "boolean") return null;
  const rows: DeviceRow[] = [];
  for (const s of r.sessions as unknown[]) {
    if (!s || typeof s !== "object") continue;
    const x = s as Record<string, unknown>;
    if (!isSessionId(x.id) || typeof x.signed_in_at !== "string" || typeof x.last_active_at !== "string") continue;
    const current = x.is_current === true;
    rows.push({
      id: x.id.toLowerCase(),
      label: deviceLabel(typeof x.user_agent === "string" ? x.user_agent : null),
      signedIn: signedInLabel(x.signed_in_at, now),
      lastActive: lastActiveLabel(x.last_active_at, now, current),
      current,
    });
  }
  rows.sort((a, b) => Number(b.current) - Number(a.current));
  const total = typeof r.total === "number" && Number.isInteger(r.total) && r.total >= rows.length ? r.total : rows.length;
  return { rows, total, canEndOthers: r.can_end_others };
}

/** what the Sign-out buttons answer (fixed codes → fixed texts; owner texts 26 Dec 2026) */
export type DeviceSignOutCode = "SIGNED_OUT" | "OTHERS_SIGNED_OUT" | "NOT_FOUND" | "CURRENT_SESSION" | "AAL2_REQUIRED" | "NOT_SIGNED_IN" | "FAILED";

export const DEVICE_TEXTS: Record<DeviceSignOutCode, string> = {
  SIGNED_OUT: "That device will be signed out the next time it opens Courage Library (within about an hour).",
  OTHERS_SIGNED_OUT: "Your other devices will be signed out the next time they open Courage Library (within about an hour).",
  NOT_FOUND: "That device is already signed out.",
  CURRENT_SESSION: "This is the device you are using. Use Sign out instead.",
  AAL2_REQUIRED: "Verify with your authenticator app first, then try again.",
  NOT_SIGNED_IN: "Please sign in again.",
  FAILED: "Something went wrong. Please try again.",
};

/** fn_sign_out_session's answer → a fixed code (anything unknown → FAILED) */
export function signOutCode(data: unknown, error: unknown): DeviceSignOutCode {
  if (error || !data || typeof data !== "object") return "FAILED";
  const code = (data as { code?: unknown }).code;
  return code === "SIGNED_OUT" || code === "NOT_FOUND" || code === "CURRENT_SESSION" || code === "AAL2_REQUIRED" || code === "NOT_SIGNED_IN" ? code : "FAILED";
}
