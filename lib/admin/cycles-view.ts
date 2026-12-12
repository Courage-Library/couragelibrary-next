/**
 * ADMIN-UX-5 (approved mockup section 2, Exams › Cycles): the pure logic of the recruitment-cycles page. No React, no env:
 * the gate loads it directly. It shows the EXISTING cycle date fields only (notification, application start / end,
 * exam window start / end) — admit card, result, official notice and posts are a later lane with a migration.
 *
 * "Students see" is what the student exam page shows, computed the same way:
 *   - the cycle students get is the one services/exam-knowledge/exam-knowledge-candidate.service.ts picks (cycles by year,
 *     newest first; the first whose status is ACTIVE or UPCOMING, else the newest) — mirrored in studentCycle();
 *   - its line is cycleInfo() from lib/exams/exam-page.ts (the student page's own function) and EXAM_PAGE copy;
 *   - an exam that is not live has no student page content (the service answers INACTIVE).
 * Dates are India dates (stored as IST calendar days); "done" means the date is today or earlier in India.
 */
import { cycleInfo } from "@/lib/exams/exam-page";
import { EXAM_PAGE } from "@/content/exam-page";
import { formatDateShort } from "@/lib/format";
import type { ExamKnowledgeCandidateView } from "@/types/exam-knowledge";

export interface CycleRow {
  id: string;
  cycleYear: number;
  status: string;
  notificationDate: string | null;
  applicationStartDate: string | null;
  applicationEndDate: string | null;
  examWindowStart: string | null;
  examWindowEnd: string | null;
}

/** "2026-07-04" from a stored date / timestamp, or null */
export const dayOf = (v: string | null): string | null => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
/** "4 Jul 2026" (India time zone; a date-only value is read as that India day) */
export const dateLabel = (v: string | null): string | null => {
  const d = dayOf(v);
  return d ? formatDateShort(`${d}T00:00:00+05:30`) : null;
};

const ENDED = new Set(["completed", "cancelled", "closed"]);

/** Past: completed / cancelled / closed, or the exam window ended before today (India). */
export function isPastCycle(c: CycleRow, todayIst: string): boolean {
  if (ENDED.has(String(c.status || "").toLowerCase())) return true;
  const end = dayOf(c.examWindowEnd);
  return Boolean(end && end < todayIst);
}

export function splitCycles(cycles: CycleRow[], todayIst: string): { current: CycleRow[]; past: CycleRow[] } {
  const sorted = [...cycles].sort((a, b) => b.cycleYear - a.cycleYear);
  return { current: sorted.filter((c) => !isPastCycle(c, todayIst)), past: sorted.filter((c) => isPastCycle(c, todayIst)) };
}

/** The cycle the student exam page uses (mirrors exam-knowledge-candidate.service.ts, "Deterministic Cycle Resolution"). */
export function studentCycle(cycles: CycleRow[]): CycleRow | null {
  const byYear = [...cycles].sort((a, b) => b.cycleYear - a.cycleYear);
  return byYear.find((c) => ["ACTIVE", "UPCOMING"].includes(c.status)) || byYear[0] || null;
}

export interface TimelineStep {
  key: "notification" | "applyOpens" | "applyCloses" | "examWindow";
  label: string;
  date: string | null;
  done: boolean;
}

/** The four steps of the EXISTING date fields, in order; a step is done when its (start) date is today or earlier. */
export function cycleTimeline(c: CycleRow, todayIst: string): TimelineStep[] {
  const done = (v: string | null) => Boolean(dayOf(v) && (dayOf(v) as string) <= todayIst);
  const start = dateLabel(c.examWindowStart);
  const end = dateLabel(c.examWindowEnd);
  return [
    { key: "notification", label: "Notification", date: dateLabel(c.notificationDate), done: done(c.notificationDate) },
    { key: "applyOpens", label: "Apply opens", date: dateLabel(c.applicationStartDate), done: done(c.applicationStartDate) },
    { key: "applyCloses", label: "Apply closes", date: dateLabel(c.applicationEndDate), done: done(c.applicationEndDate) },
    { key: "examWindow", label: "Exam window", date: start ? (end && end !== start ? `${start} – ${end}` : start) : null, done: done(c.examWindowStart) },
  ];
}

/** Any of the five existing date fields empty. */
export const datesIncomplete = (c: CycleRow): boolean =>
  [c.notificationDate, c.applicationStartDate, c.applicationEndDate, c.examWindowStart, c.examWindowEnd].some((v) => !dayOf(v));

/** The "Students see: …" text of one cycle of an exam. */
export function studentsSee(cycles: CycleRow[], c: CycleRow, examLive: boolean, now: Date = new Date()): string {
  if (!examLive) return "Nothing yet: this exam is not live";
  const shown = studentCycle(cycles);
  if (!shown || shown.id !== c.id) return shown ? `Not shown: students see cycle ${shown.cycleYear}` : "Nothing";
  const info = cycleInfo(
    {
      cycleYear: c.cycleYear,
      status: c.status,
      notificationDate: c.notificationDate,
      applicationStartDate: c.applicationStartDate,
      applicationEndDate: c.applicationEndDate,
      examStartDate: c.examWindowStart,
      examEndDate: c.examWindowEnd,
    } as unknown as ExamKnowledgeCandidateView["activeCycle"],
    now,
  );
  if (!info) return "Nothing";
  return `“${info.status} · ${info.next ?? EXAM_PAGE.cycle.noDates}”`;
}
