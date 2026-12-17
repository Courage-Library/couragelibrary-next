import "server-only";
/**
 * ADMIN-UX-5: the "Students see: …" line of Exams › Cycles, computed ON THE SERVER with the student exam page's own logic:
 *   - the cycle students get is the one services/exam-knowledge/exam-knowledge-candidate.service.ts picks (cycles by year,
 *     newest first; the first whose status is ACTIVE or UPCOMING, else the newest) — studentCycle() in cycles-view;
 *   - its line is cycleInfo() from lib/exams/exam-page.ts (the student page's own function) and EXAM_PAGE copy;
 *   - an exam that is not live has no student page content (the service answers INACTIVE).
 * Server-only on purpose: importing the student page modules into the admin client bundle regrouped webpack's chunks and
 * grew the student /exams/[slug] first load past its budget (BRAND2 P-07).
 */
import { cycleInfo } from "@/lib/exams/exam-page";
import { EXAM_PAGE } from "@/content/exam-page";
import type { ExamKnowledgeCandidateView } from "@/types/exam-knowledge";
import { studentCycle, type CycleRow } from "@/lib/admin/cycles-view";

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
      admitCardDate: c.admitCardDate, // ADMIN-DATA-1: the student line counts these too
      resultDate: c.resultDate,
      datesTentative: c.datesTentative === true, // CYCLE-AI-PREFILL (176)
    } as unknown as ExamKnowledgeCandidateView["activeCycle"],
    now,
  );
  if (!info) return "Nothing";
  return `“${info.status}${info.tentative ? ` · ${EXAM_PAGE.cycle.tentative}` : ""} · ${info.next ?? EXAM_PAGE.cycle.noDates}”`;
}

/** cycle id → its "Students see" text, for every cycle of the exam (the page passes this to the client component). */
export function studentsSeeById(cycles: CycleRow[], examLive: boolean, now: Date = new Date()): Record<string, string> {
  return Object.fromEntries(cycles.map((c) => [c.id, studentsSee(cycles, c, examLive, now)]));
}
