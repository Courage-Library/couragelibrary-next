/**
 * ONBOARD-1 Phase C — screen props from the settings data. Pure: the real pages and the screenshot fixture build the
 * screens through the same functions (so the fixture shows exactly what students will see).
 */
import type { ListedExam } from "@/lib/onboarding/schema";
import { SETTINGS_COPY as C } from "@/content/settings";
import { examDateView, minutesLabel, type OfficialDate } from "@/lib/settings/study-plan";

export type ViewInput = { exams: readonly ListedExam[]; picks: readonly string[]; official: Record<string, OfficialDate | null>; ownExamDates: Record<string, string>; today: string };

/** My exams: one small line per picked exam — official window (tentative said), else the own date, else not announced. */
export function examDateLines(i: ViewInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const slug of i.picks) {
    const v = examDateView(i.official[slug] ?? null, i.ownExamDates[slug], i.today);
    out[slug] = v.kind === "official" ? C.dates.official(v.text, v.tentative) : v.kind === "own" ? C.dates.own(v.text) : C.dates.none;
  }
  return out;
}

/** Study plan: the picked exams in order, each with its official date (wins) or the own date the student may change. */
export function studyPlanExams(i: ViewInput): { slug: string; title: string; official: { text: string; tentative: boolean } | null; own: string | null }[] {
  return i.picks.flatMap((slug) => {
    const e = i.exams.find((x) => x.slug === slug);
    if (!e) return [];
    const v = examDateView(i.official[slug] ?? null, i.ownExamDates[slug], i.today);
    return [{ slug, title: e.title, official: v.kind === "official" ? { text: v.text, tentative: v.tentative } : null, own: v.kind === "own" ? v.value : null }];
  });
}

/** Preparation › Study plan row: "60 min a day · exam 12–28 Jun 2027 (tentative)" — the MAIN exam's date (official wins) */
export function studyPlanValue(i: ViewInput & { minutes: number | null }): string {
  const main = i.picks[0];
  const v = main ? examDateView(i.official[main] ?? null, i.ownExamDates[main], i.today) : { kind: "none" as const };
  const date = v.kind === "official" ? `${v.text}${v.tentative ? " (tentative)" : ""}` : v.kind === "own" ? v.text : null;
  return C.preparation.studyValue(i.minutes ? minutesLabel(i.minutes) : null, date);
}

/** Profile: the picked exams in order, the first one is the main exam */
export function profileExams(i: Pick<ViewInput, "exams" | "picks">): { title: string; main: boolean }[] {
  return i.picks.flatMap((slug, n) => {
    const e = i.exams.find((x) => x.slug === slug);
    return e ? [{ title: e.title, main: n === 0 }] : [];
  });
}
