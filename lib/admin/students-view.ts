/**
 * ADMIN-UX-13 (item 149): view types + formatters shared by the Students pages (server and client). Pure — no clients, no
 * env. Dates are India time.
 */
export interface StudentDetail {
  id: string;
  name: string;
  email: string;
  username: string | null;
  role: "student" | "staff" | "admin";
  language: "English" | "Hindi" | null;
  hasProfile: boolean;
  isTest: boolean;
  joinedAt: string;
  lastActiveAt: string | null;
  /** null = could not be read */
  plan: { kind: "pro"; source: string | null; until: string | null } | { kind: "free" } | null;
  /** every value null = "Not available"; read-only */
  activity: {
    mocksTaken: number | null;
    averageAccuracy: number | null;
    mistakeVault: number | null;
    /** "" = no exam chosen */
    examPreparing: string | null;
    lastActiveAt: string | null;
  };
  openTickets: number | null;
  history: Array<{ id: string; kind: string; from: string; to: string | null; state: "active" | "ended" | "ended early" }> | null;
}

export interface MemberMatch {
  id: string;
  name: string;
  email: string;
  initials: string;
  plan: "pro" | "free";
  isTest: boolean;
}

export interface LibraryGrantView {
  id: string;
  memberId: string;
  memberName: string;
  memberEmail: string;
  memberInitials: string;
  startsAt: string;
  expiresAt: string | null;
  grantedBy: string;
  active: boolean;
}

const IST_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "14 Dec 2026" (India time) */
export function istDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const d = new Date(t + IST_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "07 Dec 2026, 14:05" (India time, 24 h) */
export function istStamp(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** "Mon 7 Dec" for a YYYY-MM-DD day */
export function dayName(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "today", "yesterday", "3 days ago", else the date */
export function relativeDay(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "Never";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const dayOf = (ms: number) => Math.floor((ms + IST_MS) / DAY_MS);
  const diff = dayOf(nowMs) - dayOf(t);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 30) return `${diff} days ago`;
  return istDate(iso);
}

/** relativeDay inside a sentence ("Active today", "Active 3 days ago"); a date keeps its capital month ("Active 4 Nov 2026") */
export function relativeDayInline(iso: string | null | undefined, nowMs: number): string {
  const s = relativeDay(iso, nowMs);
  return /\d{4}$/.test(s) ? s : s.toLowerCase();
}

/** today in India time, YYYY-MM-DD */
export const istTodayDay = (nowMs: number) => new Date(nowMs + IST_MS).toISOString().slice(0, 10);

/** the Library Pro duration chips → the last day of Pro (YYYY-MM-DD, India time, inclusive): today + n months */
export function addMonthsDay(fromDay: string, months: number): string {
  const [y, m, d] = fromDay.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

export const DURATION_CHIPS = [
  { key: "1", label: "1 month", months: 1 },
  { key: "3", label: "3 months", months: 3 },
  { key: "6", label: "6 months", months: 6 },
  { key: "custom", label: "Custom", months: null },
] as const;

/** "14 Dec 2026" for a YYYY-MM-DD day */
export const dayLong = (day: string) => istDate(`${day}T12:00:00.000+05:30`);
