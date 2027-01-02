import { notFound } from "next/navigation";
import type { TestResultSummary } from "@/services/assessment.service";
import { ResultView } from "@/components/assessment/result-view";
import { initialReview } from "@/lib/assessment/review-filter";
import { isCoinsEnabled } from "@/lib/coins/flag";
import { StudentShell } from "@/components/nav/student-shell";
import { NoGlassZone } from "@/components/ui/no-glass-zone";
import { StudentFooter } from "@/components/footer/student-footer";
import { navLabels } from "@/content/nav/labels";
import { trendGroup, type TrendSource } from "@/lib/assessment/result-ux";

/**
 * RESULT-UX-1 test fixture: the REAL result view inside THE student shell, with a made-up attempt, for the local page
 * checks (scripts/live/test_result_ux1_pages.cjs). Safety (no production data, ever):
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build;
 *     and a 404 on a production deployment anyway (defence in depth)
 *   - no session, no server read: every value below is synthetic (fake ids, fake student "Fixture Student")
 * Query: ?first=1 first attempt (no delta / trend / past attempts) · ?nowrong=1 no wrong answers · ?standing=1 a rank
 *        ?underline=1 the [[u]] marks in questions 1-3 (UNDERLINE-RENDER)
 *        ?practice=1 a later attempt: the "practice, unranked" note (MOCK-RULES-1 P1)
 *        ?coins=1 +20 coins earned (the coin row; shows only in a build with COINS_ENABLED=true)
 *        ?filter=wrong|skipped|marked|all&q=<n> the answer review's view (UI-3)
 */
export const dynamic = "force-dynamic";

const SECTIONS = [
  { name: "Reasoning", topics: ["Syllogism", "Coding-Decoding", "Series"] },
  { name: "General Awareness", topics: ["Modern History", "Polity", "Geography"] },
  { name: "Quant", topics: ["Number System", "Average", "Time and Work"] },
  { name: "English", topics: ["Grammar", "Vocabulary", "Comprehension"] },
];
const TOPIC_ID = (s: number, t: number) => `fx000000-0000-4000-8000-0000000${s}${t}0`;

type Q = TestResultSummary["reviewQuestions"][number];

/** UNDERLINE-RENDER (?underline=1): question 1 has underlined words, 2 a mark without its pair, 3 text that looks like HTML */
const MARKED: Record<number, { text: string; options: string[] }> = {
  1: { text: "Choose the word closest in meaning to the underlined word.\nThe judge gave a [[u]]candid[[/u]] reply to the committee.", options: ["Secret", "[[u]]Proud[[/u]]", "Frank, as in a [[u]]frank[[/u]] talk", "Weak"] },
  2: { text: "This mark has no pair: the [[u]]candid reply.", options: ["One [[u]]two", "Three [[/u]] four", "Five", "Six"] },
  3: { text: "Which tag is wrong? <script>window.__pwned = 1</script> [[u]]<img src=x onerror='window.__pwned = 1'>[[/u]]", options: ["<img src=x onerror='window.__pwned = 1'>", "<b>bold</b>", "[[u]]<script>window.__pwned = 1</script>[[/u]]", "None"] },
};

function questions(noWrong: boolean, underline: boolean): Q[] {
  const out: Q[] = [];
  let order = 0;
  SECTIONS.forEach((sec, s) => {
    for (let k = 0; k < 25; k++) {
      order++;
      const t = k % 3;
      // deterministic pattern: Quant weak + slow, Reasoning mixed, GA skips, English strong
      const r = (order * 37) % 100;
      const marked = underline && order in MARKED; // shown in the "wrong answers" list
      const skipped = marked ? false : sec.name === "General Awareness" ? r < 30 : r < 8;
      const correct = !skipped && !marked && (noWrong || (sec.name === "Quant" ? r < 45 : sec.name === "English" ? r < 85 : r < 65));
      const selected = skipped ? null : correct ? "C" : "B";
      out.push({
        mockQuestionId: `fx-mq-${order}`,
        questionId: `fx000000-0000-4000-8000-${String(order).padStart(12, "0")}`,
        questionVersionId: `fx000000-0000-4000-9000-${String(order).padStart(12, "0")}`,
        questionOrder: order,
        sectionName: sec.name,
        topicId: TOPIC_ID(s, t),
        marks: 2,
        isMarked: order % 11 === 0, // UI-3: a few marked questions for the "Marked" filter
        questionText:
          underline && MARKED[order] ? MARKED[order].text : sec.name === "Quant" && t === 0
            ? `Fixture question ${order}: the sum of three consecutive even numbers is ${60 + order}. What is the largest of them?`
            : `Fixture question ${order}: choose the correct option for this ${sec.topics[t].toLowerCase()} item. A longer stem so that the collapsed row has to truncate its one line of text.`,
        pyqTag: order % 2 === 0 ? "PYQ · SSC CGL 2026 · 22 Oct · Shift 2" : null, // IMPORTER-POLISH-B
        questionImageUrl: null,
        optionsType: "text",
        options: ["A", "B", "C", "D"].map((key, i) => ({ key, text: (underline && MARKED[order]?.options[i]) || `Option ${key} for question ${order}` })),
        selectedOption: selected,
        correctOption: "C",
        isCorrect: correct,
        marksAwarded: skipped ? 0 : correct ? 2 : -0.5,
        explanation: underline && order === 1 ? "[[u]]Candid[[/u]] means frank and open." : `Worked solution for question ${order}: option C follows from the rule for ${sec.topics[t].toLowerCase()}.`,
        topicName: sec.topics[t],
        topicSlug: null,
        timeSpentSeconds: skipped ? undefined : sec.name === "Quant" ? 90 + (order % 40) : 20 + (order % 25),
        learningSlug: t !== 2 ? `fixture-${sec.topics[t].toLowerCase().replace(/[^a-z]+/g, "-")}` : null,
        learningDocTitle: null,
        hasPublishedLearning: t !== 2,
        correction: null,
      });
    }
  });
  return out;
}

export default async function ResultFixturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const qs = questions(sp.nowrong === "1", sp.underline === "1");
  const correct = qs.filter((q) => q.selectedOption !== null && q.isCorrect).length;
  const wrong = qs.filter((q) => q.selectedOption !== null && !q.isCorrect).length;
  const skipped = qs.filter((q) => q.selectedOption === null).length;
  const total = correct * 2 - wrong * 0.5;
  const rows: TrendSource[] = [
    ["fx-a1", "2026-10-02T14:00:00Z", 58],
    ["fx-a2", "2026-10-16T14:00:00Z", 64.5],
    ["fx-a3", "2026-11-01T14:00:00Z", 71.5],
    ["fx-x50", "2026-11-05T14:00:00Z", 30, 50],
    ["fx-cur", "2026-11-23T14:12:00Z", total],
  ].map(([id, at, score, max]) => ({
    attemptId: String(id),
    status: "submitted",
    examId: "fx-exam",
    examTitle: "SSC CGL",
    mockTestId: `fx-mock-${id}`,
    mockTitle: id === "fx-cur" ? "Full Mock 3" : `Full Mock (fixture ${id})`,
    mockKind: "full_mock",
    submittedAt: String(at),
    score: Number(score),
    maxScore: Number(max ?? 200),
    accuracy: 60,
  }));
  const group = trendGroup(sp.first === "1" ? rows.filter((r) => r.attemptId === "fx-cur") : rows, "fx-cur");
  const sectionRows = SECTIONS.map((sec, s) => {
    const sq = qs.filter((q) => q.sectionName === sec.name);
    const att = sq.filter((q) => q.selectedOption !== null);
    const ok = att.filter((q) => q.isCorrect).length;
    return {
      id: `fx-sec-${s}`,
      sectionName: sec.name,
      totalQuestions: sq.length,
      attemptedCount: att.length,
      correctCount: ok,
      incorrectCount: att.length - ok,
      unansweredCount: sq.length - att.length,
      sectionScore: ok * 2 - (att.length - ok) * 0.5,
      maxScore: 50,
      accuracyPercentage: att.length ? Number(((ok / att.length) * 100).toFixed(2)) : 0,
      timeSpentSeconds: sq.reduce((a, q) => a + (q.timeSpentSeconds ?? 0), 0),
      durationMinutes: null,
    };
  });
  const data: TestResultSummary = {
    result: {
      id: "fx-result",
      attemptId: "fx-cur",
      totalQuestions: qs.length,
      attemptedCount: correct + wrong,
      correctCount: correct,
      incorrectCount: wrong,
      unansweredCount: skipped,
      totalScore: total,
      maxScore: 200,
      accuracyPercentage: Number(((correct / Math.max(1, correct + wrong)) * 100).toFixed(2)),
      timeSpentSeconds: 3490,
      rank: null,
      percentile: null,
    },
    test: { id: "fx-mock-fx-cur", title: "SSC CGL Tier 1 · Full Mock 3", durationMinutes: 60, totalQuestions: 100, totalMarks: 200 },
    standing: sp.standing === "1" && sp.practice !== "1" ? { rank: 12, percentile: 81, n: 64 } : null,
    unrankedPractice: sp.practice === "1",
    security: { candidateId: "fx-user", maskedId: "CL••••FX00", attemptIdShort: "FX0000", examTitle: "SSC CGL", timestamp: "23 Nov 2026, 7:42 pm" },
    rewards: { completionCoins: 0, completionReason: "", isAccuracyEligible: false, minAttemptRequired: 0, accuracyPercentage: 0, accuracyBonusCoins: 0, accuracyReason: "", streakCoins: 0, streakReason: "", currentStreak: 0, totalCoinsEarned: sp.coins === "1" ? 20 : 0 },
    insights: { strongestSection: null, weakestSection: null, accuracyLevel: "", speedSecondsPerQuestion: 0, reviewCount: wrong },
    analysis: {
      negativeMarksLost: wrong * 0.5,
      takeaways: [],
      trend: null,
      examSlug: "ssc-cgl",
      memoryLockEnabled: true,
      trendGroup: group,
      practiceTopicIds: [TOPIC_ID(2, 0), TOPIC_ID(2, 1), TOPIC_ID(0, 0)],
      practiceEnabled: true,
    },
    sections: sectionRows,
    reviewQuestions: qs,
  };
  const view = initialReview(qs, { filter: sp.filter, q: sp.q });
  return (
    <StudentShell
      t={navLabels("en")}
      account={{ name: "Fixture Student", isStaff: false }}
      flags={{ practice: true, payments: false }}
      paywall={Promise.resolve(false)}
      pathname="/mock-tests/fx-cur/result"
      footer={<StudentFooter />}
    >
      <NoGlassZone>
        {/* ?coins=1 shows the coin row only in a build with COINS_ENABLED=true, like the real page */}
        <ResultView data={data} coinsEnabled={sp.coins === "1" && isCoinsEnabled()} initialFilter={view.filter} initialQ={view.q} />
      </NoGlassZone>
    </StudentShell>
  );
}
