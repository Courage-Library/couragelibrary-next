/**
 * ONBOARD-1 Phase C → ONBOARD-FIX-1 (mockup v4) — screen props from the settings data. Pure: the real pages and the
 * screenshot fixture build the screens through the same functions (so the fixture shows exactly what students will see).
 */
import type { ListedExam } from "@/lib/onboarding/schema";
import { examDateView, type OfficialDate } from "@/lib/settings/study-plan";

export type ViewInput = { exams: readonly ListedExam[]; picks: readonly string[]; official: Record<string, OfficialDate | null>; ownExamDates: Record<string, string>; today: string };

/** My exams: one small line per picked exam — official window (tentative said), else the own date, else not announced. */
export function examDateLines(i: ViewInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const slug of i.picks) {
    const v = examDateView(i.official[slug] ?? null, i.ownExamDates[slug], i.today);
    out[slug] = v.kind === "official" ? `Exam window ${v.text}${v.tentative ? " · tentative" : ""}` : v.kind === "own" ? `Your date: ${v.text}` : "Date not announced";
  }
  return out;
}

export type PlanExam = { slug: string; title: string; official: { text: string; tentative: boolean } | null; own: string | null };

/** Exam dates: the picked exams in order, each with its official date (wins) or the own date the student may change. */
export function studyPlanExams(i: ViewInput): PlanExam[] {
  return i.picks.flatMap((slug) => {
    const e = i.exams.find((x) => x.slug === slug);
    if (!e) return [];
    const v = examDateView(i.official[slug] ?? null, i.ownExamDates[slug], i.today);
    return [{ slug, title: e.title, official: v.kind === "official" ? { text: v.text, tentative: v.tentative } : null, own: v.kind === "own" ? v.value : null }];
  });
}

/** Profile: the picked exams in order, the first one is the main exam */
export function profileExams(i: Pick<ViewInput, "exams" | "picks">): { slug: string; title: string; main: boolean }[] {
  return i.picks.flatMap((slug, n) => {
    const e = i.exams.find((x) => x.slug === slug);
    return e ? [{ slug, title: e.title, main: n === 0 }] : [];
  });
}
