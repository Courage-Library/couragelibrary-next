/**
 * ADMIN-UX-15 — the admin Dashboard's pure logic (no server, no database; safe everywhere, tested offline by
 * scripts/test_admin_ux15.cjs). The server read model is lib/admin/dashboard.ts; the screen is app/(site)/admin/page.tsx.
 *
 * Owner decisions (Step 0, 2026-12-14):
 *   1 active student  any mock attempt started, practice answer, custom practice session or lesson progress in the
 *                     period; QA identities and admin / staff accounts never count
 *   3 ₹               live PRO_PLAN payments captured in the IST calendar month, NET of refunds; "this month" whatever
 *                     the period chip says
 *   4 change          Students = total at period end vs period start (= new in the period); Pro = rebuilt from
 *                     starts / expiries / revocations (an inactive grant without revoked_at counts at no time); mocks
 *                     and active students = this period vs the one before
 *   5 readiness       newest non-archived cycle → its first active tier; needed = the full-mock plan's sections (one
 *                     member per choice group); published is capped per section; live exams first, then drafts closest
 *                     to launch
 * A value that cannot be read honestly is null → the tile says "Not available" (never a partial number).
 */
import { isProEntitlement, type EntitlementLike } from "./students-core";

export const PERIODS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIODS)[number];
export const DEFAULT_PERIOD: PeriodDays = 30;

/** ?period= → one of the three chips (anything else → the default) */
export function parsePeriod(v: unknown): PeriodDays {
  const s = Array.isArray(v) ? v[0] : v;
  const n = Number(s);
  return (PERIODS as readonly number[]).includes(n) ? (n as PeriodDays) : DEFAULT_PERIOD;
}

const DAY = 86400e3;
/** India has no daylight saving: IST is always UTC+05:30 */
const IST_OFFSET = 330 * 60e3;

/** the IST calendar day of an instant, as YYYY-MM-DD */
export function istDay(t: Date | string | number): string {
  return new Date(new Date(t).getTime() + IST_OFFSET).toISOString().slice(0, 10);
}

/** the instant an IST calendar day (YYYY-MM-DD) starts */
export function istDayStart(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - IST_OFFSET);
}

export interface PeriodBounds {
  days: PeriodDays;
  /** start of the current period: IST midnight, (days − 1) days before today */
  start: Date;
  /** start of the previous period of the same length (it ends at `start`) */
  prevStart: Date;
  end: Date;
  /** the IST days of the current period, oldest first (days entries; the last one is today) */
  dayKeys: string[];
}

export function periodBounds(now: Date, days: PeriodDays): PeriodBounds {
  const today = istDay(now);
  const start = new Date(istDayStart(today).getTime() - (days - 1) * DAY);
  const prevStart = new Date(start.getTime() - days * DAY);
  const dayKeys = Array.from({ length: days }, (_, i) => istDay(start.getTime() + i * DAY + 1));
  return { days, start, prevStart, end: now, dayKeys };
}

/** start of the IST calendar month that contains `now` */
export function istMonthStart(now: Date): Date {
  return istDayStart(`${istDay(now).slice(0, 8)}01`);
}

export type ChangeTone = "up" | "flat" | "down";
export interface Change {
  delta: number;
  tone: ChangeTone;
}

/** change vs the previous period; null when either side is unknown */
export function change(cur: number | null, prev: number | null): Change | null {
  if (cur === null || prev === null) return null;
  const delta = cur - prev;
  return { delta, tone: delta > 0 ? "up" : delta < 0 ? "down" : "flat" };
}

/** the words under a KPI: "+12 vs previous 30 days" / "−3 vs previous 30 days" / "Same as previous 30 days" */
export function changeText(c: Change | null, days: PeriodDays): string | null {
  if (!c) return null;
  if (c.delta === 0) return `Same as previous ${days} days`;
  const n = Math.abs(c.delta).toLocaleString("en-IN");
  return `${c.delta > 0 ? "+" : "−"}${n} vs previous ${days} days`;
}

// ── accounts ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AccountRow {
  id: string;
  createdAt: string;
  /** a QA identity (the shared QA definition) */
  /** a test account by ADMIN-UX-13's isTestAccount (never stored, returned or shown) */
  test: boolean;
  /** an admin or staff account */
  team: boolean;
}

export interface StudentsSummary {
  /** real students now (QA identities and admin / staff excluded) */
  realTotal: number;
  /** total at the start of the current period (accounts created before it) */
  atStart: number;
  newInPeriod: number;
  newPrevPeriod: number;
  /** new sign-ups per IST day of the current period */
  signupsPerDay: number[];
  /** QA and admin / staff account ids — never counted in any student number */
  excluded: Set<string>;
}

export function summarizeStudents(accounts: AccountRow[], b: PeriodBounds): StudentsSummary {
  const excluded = new Set<string>();
  const index = new Map(b.dayKeys.map((k, i) => [k, i]));
  const signupsPerDay = b.dayKeys.map(() => 0);
  let realTotal = 0;
  let atStart = 0;
  let newPrevPeriod = 0;
  const startMs = b.start.getTime();
  const prevMs = b.prevStart.getTime();
  const endMs = b.end.getTime();
  for (const a of accounts) {
    if (a.test || a.team) {
      excluded.add(a.id);
      continue;
    }
    const t = Date.parse(a.createdAt);
    if (!Number.isFinite(t) || t > endMs) continue;
    realTotal++;
    if (t < startMs) {
      atStart++;
      if (t >= prevMs) newPrevPeriod++;
    } else {
      const i = index.get(istDay(t));
      if (i !== undefined) signupsPerDay[i]++;
    }
  }
  return { realTotal, atStart, newInPeriod: realTotal - atStart, newPrevPeriod, signupsPerDay, excluded };
}

// ── activity ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ActivityRow {
  userId: string;
  at: string;
}

export interface ActivitySummary {
  /** distinct students active in the current period */
  active: number;
  activePrev: number;
  /** distinct students active per IST day of the current period */
  activePerDay: number[];
}

/** distinct active students (excluded accounts dropped) in the period, the previous one, and per day */
export function summarizeActivity(rows: ActivityRow[], excluded: Set<string>, b: PeriodBounds): ActivitySummary {
  const cur = new Set<string>();
  const prev = new Set<string>();
  const index = new Map(b.dayKeys.map((k, i) => [k, i]));
  const perDay = b.dayKeys.map(() => new Set<string>());
  const startMs = b.start.getTime();
  const prevMs = b.prevStart.getTime();
  const endMs = b.end.getTime();
  for (const r of rows) {
    if (!r.userId || excluded.has(r.userId)) continue;
    const t = Date.parse(r.at);
    if (!Number.isFinite(t) || t < prevMs || t > endMs) continue;
    if (t < startMs) prev.add(r.userId);
    else {
      cur.add(r.userId);
      const i = index.get(istDay(t));
      if (i !== undefined) perDay[i].add(r.userId);
    }
  }
  return { active: cur.size, activePrev: prev.size, activePerDay: perDay.map((s) => s.size) };
}

/** completed mocks in the period and the previous one (excluded accounts dropped) */
export function countInPeriods(rows: ActivityRow[], excluded: Set<string>, b: PeriodBounds): { cur: number; prev: number } {
  let cur = 0;
  let prev = 0;
  const startMs = b.start.getTime();
  const prevMs = b.prevStart.getTime();
  const endMs = b.end.getTime();
  for (const r of rows) {
    if (!r.userId || excluded.has(r.userId)) continue;
    const t = Date.parse(r.at);
    if (!Number.isFinite(t) || t < prevMs || t > endMs) continue;
    if (t < startMs) prev++;
    else cur++;
  }
  return { cur, prev };
}

/** the chart heading states the finding (owner: "heading states the finding") */
export function chartFinding(activePerDay: number[], signupsPerDay: number[], activeChange: Change | null, days: PeriodDays): string {
  const anyActive = activePerDay.some((n) => n > 0);
  const signups = signupsPerDay.reduce((a, n) => a + n, 0);
  if (!anyActive && signups === 0) return `No student activity or sign-ups in the last ${days} days`;
  const su = `${signups.toLocaleString("en-IN")} new sign-up${signups === 1 ? "" : "s"}`;
  if (!activeChange || activeChange.delta === 0) return `Active students held steady over the last ${days} days, with ${su}`;
  const n = Math.abs(activeChange.delta).toLocaleString("en-IN");
  return `Active students ${activeChange.delta > 0 ? "rose" : "fell"} by ${n} compared with the previous ${days} days, with ${su}`;
}

// ── Pro and money ─────────────────────────────────────────────────────────────────────────────────────────────────

/** the Pro entitlement types — the ones UX-13's isProEntitlement accepts (used only to narrow the read) */
export const PRO_TYPES = ["PRO_SUBSCRIPTION", "PROMOTIONAL_PASS"] as const;

/**
 * Distinct Pro members at instant t, by ADMIN-UX-13's isProEntitlement (the one Pro rule of the admin side — no copy here).
 * Now (t ≥ nowMs) is exactly that rule, so the number equals UX-13's. An earlier instant asks the same rule about the
 * grant as it stood then: a revocation dated after t had not happened yet. An inactive grant without revoked_at has no
 * date, so it counts at no time (owner decision 4).
 */
export function proMembersAt(rows: EntitlementLike[], excluded: Set<string>, t: Date, nowMs: number): number {
  const ms = t.getTime();
  const users = new Set<string>();
  for (const e of rows) {
    if (excluded.has(e.user_id)) continue;
    const before = ms < nowMs && e.revoked_at !== null && Date.parse(e.revoked_at) > ms;
    if (before ? isProEntitlement({ ...e, is_active: true, revoked_at: null }, ms) : isProEntitlement(e, ms)) users.add(e.user_id);
  }
  return users.size;
}

export interface PaymentRow {
  userId: string | null;
  /** rupees */
  amount: number;
  /** rupees refunded so far (partial or full) */
  refundAmount: number | null;
  capturedAt: string | null;
}

/** ₹ paid in the IST month that contains `now`, net of refunds (owner decision 3); rows are live PRO_PLAN payments */
export function netPaidThisMonth(rows: PaymentRow[], excluded: Set<string>, now: Date): number {
  const from = istMonthStart(now).getTime();
  const to = now.getTime();
  let paise = 0;
  for (const r of rows) {
    if (r.userId && excluded.has(r.userId)) continue;
    if (!r.capturedAt) continue;
    const t = Date.parse(r.capturedAt);
    if (!Number.isFinite(t) || t < from || t > to) continue;
    paise += Math.round(Number(r.amount) * 100) - Math.round(Number(r.refundAmount ?? 0) * 100);
  }
  return paise / 100;
}

export function formatRupees(n: number): string {
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

// ── content readiness ─────────────────────────────────────────────────────────────────────────────────────────────

export const GUIDE_TARGET = 24;

export interface ReadinessSection {
  subjectId: string | null;
  name: string;
  required: number;
  choiceGroup: string | null;
}

export interface ReadinessInput {
  examId: string;
  title: string;
  live: boolean;
  /** the full-mock plan of the chosen pattern; null = no active pattern yet */
  sections: ReadinessSection[] | null;
  /** eligible published questions per section subject (fn_mock_section_counts) */
  eligible: Map<string, number>;
  lessons: number;
  guides: number;
}

export interface ReadinessRow {
  examId: string;
  title: string;
  live: boolean;
  /** null = "no pattern yet" */
  questions: { published: number; needed: number; ready: boolean } | null;
  lessons: number;
  guides: number;
}

/**
 * Questions published vs needed for the first full mock. Each section counts at most its own requirement (a surplus in
 * one section never hides a gap in another); a choice group counts its best-covered member once.
 */
export function readinessQuestions(sections: ReadinessSection[], eligible: Map<string, number>): { published: number; needed: number; ready: boolean } {
  let published = 0;
  let needed = 0;
  const groups = new Map<string, Array<{ have: number; need: number }>>();
  for (const s of sections) {
    const need = Math.max(0, s.required);
    const have = Math.min(need, s.subjectId ? (eligible.get(s.subjectId) ?? 0) : 0);
    if (s.choiceGroup) groups.set(s.choiceGroup, [...(groups.get(s.choiceGroup) ?? []), { have, need }]);
    else {
      published += have;
      needed += need;
    }
  }
  for (const members of groups.values()) {
    const best = members.reduce((a, m) => (m.need - m.have < a.need - a.have || (m.need - m.have === a.need - a.have && m.need < a.need) ? m : a));
    published += best.have;
    needed += best.need;
  }
  return { published, needed, ready: needed > 0 && published >= needed };
}

/** live exams first, then drafts closest to launch (highest share of the needed questions), then by title */
export function buildReadiness(inputs: ReadinessInput[]): ReadinessRow[] {
  const rows: ReadinessRow[] = inputs.map((e) => ({
    examId: e.examId,
    title: e.title,
    live: e.live,
    questions: e.sections && e.sections.length ? readinessQuestions(e.sections, e.eligible) : null,
    lessons: e.lessons,
    guides: Math.min(e.guides, GUIDE_TARGET),
  }));
  const share = (r: ReadinessRow) => (r.questions && r.questions.needed > 0 ? r.questions.published / r.questions.needed : -1);
  return rows.sort((a, b) => Number(b.live) - Number(a.live) || share(b) - share(a) || a.title.localeCompare(b.title));
}

// ── needs you ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type NeedKey = "tickets" | "reports" | "review" | "flags" | "ca" | "library" | "logos";
export interface NeedItem {
  key: NeedKey;
  label: string;
  /** null = could not be read → "Not available" */
  count: number | null;
  href: string;
}

/** "All clear" only when every item was read and is 0 (an unreadable item never counts as clear) */
export function allClear(items: NeedItem[]): boolean {
  return items.length > 0 && items.every((i) => i.count === 0);
}

// ── recent activity ───────────────────────────────────────────────────────────────────────────────────────────────

/** one audit event as a plain sentence: "Question approved — Jan." (codes and first names only; never e-mails/values) */
export function auditSentence(words: string, firstName: string | null): string {
  return firstName ? `${words} — ${firstName}` : words;
}
