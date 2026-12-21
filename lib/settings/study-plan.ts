/**
 * ONBOARD-1 Phase C (decision 119 "later questions"; mockup approved 21 Dec 2026) — the study plan rules. Pure; shared by the
 * Study plan + My exams screens, the server action and the offline gate (scripts/test_onboard1_c.cjs). The database
 * (fn_save_study_plan, migration 183) checks the same rules again and is authoritative.
 *   Daily time: 30 / 60 / 90 / 120 minutes (an old 15 from F0 still shows until the student changes it).
 *   Exam date: the OFFICIAL date of the exam's cycle is used automatically (tentative included, said so). The student may
 *   add an own date only while there is none; once the official date is published it replaces the own date (on read).
 *   Own dates: only for the student's picked exams, at most 3, a real date within today .. today + 3 years (India time).
 */
import { todayInIndia } from "@/lib/onboarding/schema";

export const STUDY_MINUTES = [30, 60, 90, 120] as const;
export type StudyMinutes = (typeof STUDY_MINUTES)[number];
export const OWN_DATE_YEARS = 3;
export const DATE_RX = /^\d{4}-\d{2}-\d{2}$/;

export function minutesLabel(m: number): string {
  return m === 120 ? "2 hours" : `${m} min`;
}

/** A cycle as read for the student (RLS: non-archived cycles only). */
export type CycleRow = {
  examId: string;
  status: string | null;
  cycleYear: number | null;
  createdAt: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  tentative: boolean;
};
export type OfficialDate = { start: string; end: string | null; tentative: boolean };

/** The cycle a goal follows: the active one first, then the newest year, then the newest row (= fn_save_onboarding). */
export function pickCycle(cycles: readonly CycleRow[]): CycleRow | null {
  return (
    [...cycles].sort(
      (a, b) =>
        Number(b.status === "active") - Number(a.status === "active") ||
        (b.cycleYear ?? 0) - (a.cycleYear ?? 0) ||
        String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
    )[0] ?? null
  );
}

/** The official exam date, if the cycle has one that is not over yet; else null ("not announced yet"). */
export function officialDate(cycle: CycleRow | null, today: string = todayInIndia()): OfficialDate | null {
  if (!cycle || !cycle.windowStart || !DATE_RX.test(cycle.windowStart)) return null;
  const end = cycle.windowEnd && DATE_RX.test(cycle.windowEnd) && cycle.windowEnd >= cycle.windowStart ? cycle.windowEnd : null;
  if ((end ?? cycle.windowStart) < today) return null; // that exam is over: the next one is not announced yet
  return { start: cycle.windowStart, end: end && end !== cycle.windowStart ? end : null, tentative: cycle.tentative === true };
}

/** A real calendar date in YYYY-MM-DD (rejects 30 Feb). */
export function isRealDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RX.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** today + 3 years, the last date an own exam date may have (the database computes the same in India time). */
export function maxOwnDate(today: string = todayInIndia()): string {
  const d = new Date(`${today}T00:00:00Z`);
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + OWN_DATE_YEARS);
  if (d.getUTCMonth() !== month) d.setUTCDate(0); // 29 Feb + 3 years = 28 Feb, as in PostgreSQL (not 1 Mar)
  return d.toISOString().slice(0, 10);
}

export type OwnDatesCheck = { ok: true; value: Record<string, string> } | { ok: false; reason: "TOO_MANY" | "NOT_PICKED" | "NOT_A_DATE" | "OUT_OF_RANGE" };

/** The same rules as fn_save_study_plan (an early, friendly answer; the database decides). */
export function checkOwnDates(raw: unknown, picks: readonly string[], today: string = todayInIndia()): OwnDatesCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "NOT_A_DATE" };
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 3) return { ok: false, reason: "TOO_MANY" };
  const max = maxOwnDate(today);
  const out: Record<string, string> = {};
  for (const [slug, v] of entries) {
    if (!picks.includes(slug)) return { ok: false, reason: "NOT_PICKED" };
    if (!isRealDate(v)) return { ok: false, reason: "NOT_A_DATE" };
    if (v < today || v > max) return { ok: false, reason: "OUT_OF_RANGE" };
    out[slug] = v;
  }
  return { ok: true, value: out };
}

export function isStudyMinutes(v: unknown): v is StudyMinutes {
  return typeof v === "number" && (STUDY_MINUTES as readonly number[]).includes(v);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = (v: string) => ({ y: Number(v.slice(0, 4)), m: Number(v.slice(5, 7)), d: Number(v.slice(8, 10)) });

/** "12 Jun 2026"; a window "12–28 Jun 2026" / "28 Jun – 3 Jul 2026" / across years in full. */
export function formatExamDate(start: string, end: string | null = null): string {
  const a = parts(start);
  if (!end) return `${a.d} ${MONTHS[a.m - 1]} ${a.y}`;
  const b = parts(end);
  if (a.y !== b.y) return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  return `${a.d}–${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
}

export type ExamDateView = { kind: "official"; text: string; tentative: boolean } | { kind: "own"; text: string; value: string } | { kind: "none" };

/** What the student sees for one exam: official (wins) → own → not announced. */
export function examDateView(official: OfficialDate | null, own: string | null | undefined, today: string = todayInIndia()): ExamDateView {
  if (official) return { kind: "official", text: formatExamDate(official.start, official.end), tentative: official.tentative };
  if (own && isRealDate(own) && own >= today) return { kind: "own", text: formatExamDate(own), value: own };
  return { kind: "none" };
}
