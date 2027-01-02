import { notFound } from "next/navigation";
import { ResultView } from "@/components/assessment/result-view";
import { initialReview } from "@/lib/assessment/review-filter";
import { MistakeCard } from "@/components/mistakes/mistake-card";
import { AdminPatternPage } from "@/components/admin/admin-sections-manager";
import type { TestResultSummary } from "@/services/assessment.service";
import type { MistakeListItem } from "@/services/mistake.service";
import type { AdminPatternItem, AdminSectionItem } from "@/services/admin.service";
import type { PassageInfo } from "@/lib/assessment/passage-groups";

/**
 * PASSAGE-GROUPS P2a screenshot fixture — exists ONLY in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions),
 * never in a deployed build (and 404 on production even then). Synthetic data with fake ids: no sign-in, no database read
 * or write, no personal data. Gate: PASSAGE-GROUPS-P2A PA-11 (+ N-4 … N-6). Shots: docs/design/screens/passage-groups-p2a/.
 *   ?screen=result  the result page with two passage sets (set 2: 3 of 5 right)
 *   ?screen=vault   a Mistake Vault card of a set question ("Show the passage")
 *   ?screen=admin   one pattern's page with the read-only "passage sets per section" fact
 */
export const dynamic = "force-dynamic";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const PASSAGE_1: PassageInfo = {
  kind: "reading",
  title: "The village market",
  text:
    "Every Thursday the square outside the old temple fills with stalls. Farmers bring vegetables before sunrise, potters set out rows of clay lamps, and a tailor works a hand-cranked machine under a neem tree.\n\n" +
    "Prices are rarely written down. A buyer and a seller agree on a figure after a short, good-humoured argument, and regular customers are often given a little extra.\n\n" +
    "In recent years a few stalls have begun to accept payments by phone, but most of the trade is still in cash, and the market closes when the light fails.",
};
const PASSAGE_2: PassageInfo = {
  kind: "cloze",
  title: "Rain in the hills",
  text:
    "The monsoon (1) ___ early that year. Within a week the streams that had been dry for months were (2) ___ with brown water, and the terraced fields turned a (3) ___ green. Farmers who had (4) ___ for rain now worried about landslides, and the road to the valley was (5) ___ twice.",
};

const opts = (a: string, b: string, c: string, d: string) => [
  { key: "A", text: a },
  { key: "B", text: b },
  { key: "C", text: c },
  { key: "D", text: d },
];

type RQ = TestResultSummary["reviewQuestions"][number];
const q = (order: number, text: string, o: RQ["options"], sel: string | null, key: string, passage: RQ["passage"]): RQ => ({
  mockQuestionId: ID(100 + order),
  questionId: ID(200 + order),
  questionVersionId: ID(300 + order),
  questionOrder: order,
  sectionName: "English Comprehension",
  topicId: ID(400 + (passage ? 1 : 2)),
  marks: 2,
  isMarked: false,
  questionText: text,
  options: o,
  selectedOption: sel,
  correctOption: key,
  isCorrect: sel === key,
  marksAwarded: sel === null ? 0 : sel === key ? 2 : -0.5,
  explanation: "Synthetic explanation for the fixture.",
  topicName: passage ? (passage.group === "p1" ? "Reading comprehension" : "Cloze test") : "Synonyms",
  topicSlug: null,
  timeSpentSeconds: 40 + order,
  passage,
});

const REVIEW: RQ[] = [
  q(1, "Choose the word closest in meaning to ABUNDANT.", opts("Scarce", "Plentiful", "Hidden", "Costly"), "B", "B", null),
  q(2, "When is the market held?", opts("Every day", "On Mondays", "On Thursdays", "Once a month"), "C", "C", { group: "p1", position: 1, count: 3 }),
  q(3, "How are prices usually settled?", opts("From a printed list", "By agreement after bargaining", "By the temple office", "By weight only"), "A", "B", { group: "p1", position: 2, count: 3 }),
  q(4, "Which change does the passage mention?", opts("A new road", "Payments by phone", "Night opening", "Fixed prices"), "B", "B", { group: "p1", position: 3, count: 3 }),
  q(5, "Fill blank (1).", opts("arrived", "arrives", "arriving", "arrive"), "A", "A", { group: "p2", position: 1, count: 5 }),
  q(6, "Fill blank (2).", opts("empty", "swollen", "frozen", "quiet"), "B", "B", { group: "p2", position: 2, count: 5 }),
  q(7, "Fill blank (3).", opts("dull", "pale", "brilliant", "grey"), "A", "C", { group: "p2", position: 3, count: 5 }),
  q(8, "Fill blank (4).", opts("prayed", "paid", "played", "prepared"), "A", "A", { group: "p2", position: 4, count: 5 }),
  q(9, "Fill blank (5).", opts("opened", "blocked", "built", "widened"), null, "B", { group: "p2", position: 5, count: 5 }),
  q(10, "Choose the correctly spelt word.", opts("Accomodate", "Acommodate", "Accommodate", "Acomodate"), "C", "C", null),
];

const correct = REVIEW.filter((r) => r.isCorrect).length;
const attempted = REVIEW.filter((r) => r.selectedOption !== null).length;
const score = REVIEW.reduce((s, r) => s + r.marksAwarded, 0);

const RESULT: TestResultSummary = {
  result: {
    id: ID(1),
    attemptId: ID(2),
    totalQuestions: REVIEW.length,
    attemptedCount: attempted,
    correctCount: correct,
    incorrectCount: attempted - correct,
    unansweredCount: REVIEW.length - attempted,
    totalScore: score,
    maxScore: 20,
    accuracyPercentage: Math.round((correct / attempted) * 100),
    timeSpentSeconds: 540,
    rank: null,
    percentile: null,
  },
  test: { id: ID(3), title: "Fixture mock · English with passage sets", durationMinutes: 12, totalQuestions: REVIEW.length, totalMarks: 20 },
  standing: null,
  unrankedPractice: false,
  security: { candidateId: "FIXTURE", maskedId: "FX-0000", attemptIdShort: "FX00", examTitle: "Fixture exam", timestamp: "2026-12-28T10:00:00Z" },
  rewards: {
    completionCoins: 0,
    completionReason: "",
    isAccuracyEligible: false,
    minAttemptRequired: 0,
    accuracyPercentage: 0,
    accuracyBonusCoins: 0,
    accuracyReason: "",
    streakCoins: 0,
    streakReason: "",
    currentStreak: 0,
    totalCoinsEarned: 0,
  },
  insights: { accuracyLevel: "Good", speedSecondsPerQuestion: 54, reviewCount: 0 },
  analysis: {
    negativeMarksLost: 1,
    takeaways: [],
    trend: null,
    examSlug: null,
    memoryLockEnabled: false,
    trendGroup: null,
    practiceTopicIds: [],
    practiceEnabled: false,
  },
  sections: [
    {
      sectionName: "English Comprehension",
      totalQuestions: REVIEW.length,
      attemptedCount: attempted,
      correctCount: correct,
      incorrectCount: attempted - correct,
      unansweredCount: REVIEW.length - attempted,
      sectionScore: score,
      maxScore: 20,
      accuracyPercentage: Math.round((correct / attempted) * 100),
    },
  ],
  reviewQuestions: REVIEW,
  passages: { p1: PASSAGE_1, p2: PASSAGE_2 },
};

const MISTAKE: MistakeListItem = {
  vaultId: ID(500),
  questionId: ID(203),
  questionText: "How are prices usually settled?",
  passage: PASSAGE_1,
  topicName: "Reading comprehension",
  subjectName: "English",
  totalMistakesCount: 1,
  consecutiveCorrect: 0,
  lifecycleStatus: "UNRESOLVED",
  primaryCognitiveTypeId: "fixture",
  primaryCognitiveName: "Misread the passage",
  userOverrideCognitiveTypeId: null,
  hasNote: false,
  lastMistakeAt: "2026-12-27T10:00:00Z",
  masteredAt: null,
};

const PATTERN: AdminPatternItem = {
  id: ID(600),
  name: "Tier 1 · Fixture pattern",
  tierName: "Tier 1",
  cycleYear: 2072,
  durationMinutes: 60,
  totalQuestions: 100,
  totalMarks: 200,
  negativeMarkValue: 0.5,
  isActive: true,
  categoryId: ID(601),
  categoryName: "Fixture exam",
  categorySlug: "fixture-exam",
  sectionsCount: 2,
  mockTestsCount: 0,
  questionsCount: 0,
  createdAt: "2026-12-28T10:00:00Z",
  maxPassageSets: 2,
};

const section = (n: number, name: string, subject: string): AdminSectionItem => ({
  id: ID(700 + n),
  name,
  slug: `fixture-${n}`,
  subjectName: subject,
  subjectId: ID(800 + n),
  questionCount: 25,
  questionsInBank: 40,
  questionsPublished: 30,
  topicsCount: 6,
  marksPerQuestion: 2,
  totalMarks: 50,
  negativeMark: 0.5,
  isActive: true,
  choiceGroup: null,
});

export default async function PassageFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string; filter?: string; q?: string }> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { screen, filter, q } = await searchParams;
  if (screen === "vault") {
    return (
      <div className="mx-auto max-w-3xl p-4" data-passage-fixture="vault">
        <MistakeCard mistake={MISTAKE} />
      </div>
    );
  }
  if (screen === "admin") {
    return (
      <div className="p-4" data-passage-fixture="admin">
        <AdminPatternPage
          pattern={PATTERN}
          sections={[section(1, "English Comprehension", "English"), section(2, "General Awareness", "General Awareness")]}
          subjects={[]}
          mockCount={0}
        />
      </div>
    );
  }
  const view = initialReview(RESULT.reviewQuestions, { filter, q });
  return (
    <div data-passage-fixture="result">
      {/* UI-3: the result view is server-rendered; only its answer review is a client part (no useSearchParams) */}
      <ResultView data={RESULT} coinsEnabled={false} initialFilter={view.filter} initialQ={view.q} />
    </div>
  );
}
