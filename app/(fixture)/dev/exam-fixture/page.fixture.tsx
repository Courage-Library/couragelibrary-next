import { notFound } from "next/navigation";
import type { ActiveAttemptSession, ActiveTestQuestion } from "@/services/assessment.service";
import { MockTestPlayerClient } from "@/app/(exam)/mock-tests/[id]/take/player-client";
import { NoGlassZone } from "@/components/ui/no-glass-zone";
import { ExamAvatar, ExamName } from "@/components/assessment/exam-candidate";
import "@/components/assessment/exam-console.css";

/**
 * EXAM-UX-1 test fixture: the REAL exam player with a synthetic attempt, for the local page checks
 * (scripts/live/test_exam_ux1_pages.cjs). Safety (no production rows, ever):
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build;
 *     and a 404 on a production deployment anyway (defence in depth)
 *   - no server read: the attempt below is made up (fake ids); the page checks fake every /api/assessment/* call, and the
 *     server would refuse a fake attempt id regardless (not the caller's attempt)
 * Query: ?remaining=<seconds> (default 3600) · ?answered=<n> answered questions to start with · ?long=1 a long passage first
 *        ?underline=1 the [[u]] marks in questions 1-3 (UNDERLINE-RENDER)
 *        ?passage=1 questions 81-85 (English) are ONE reading set (PASSAGE-GROUPS P2a); the attempt opens on question 81
 *        ?who=0 the profile read failed (UI-2: the neutral avatar circle, no name); otherwise a made-up profile
 */
export const dynamic = "force-dynamic";

const SECTIONS = [
  { id: "sec-gi", name: "General Intelligence & Reasoning", n: 25 },
  { id: "sec-ga", name: "General Awareness", n: 25 },
  { id: "sec-qa", name: "Quantitative Aptitude", n: 30 },
  { id: "sec-en", name: "English Comprehension", n: 25 },
];

const PASSAGE = Array.from({ length: 14 }, (_, i) =>
  `Paragraph ${i + 1}. The committee reviewed the long-term effects of the policy on rural employment, savings and access to credit, and noted that the outcomes varied by region, season and the size of the household. `,
).join("\n\n");

/** UNDERLINE-RENDER (?underline=1): question 1 has underlined words, 2 a mark without its pair, 3 text that looks like HTML */
const MARKED: Record<number, { text: string; options: string[] }> = {
  1: { text: "Choose the word closest in meaning to the underlined word.\nThe judge gave a [[u]]candid[[/u]] reply to the committee.", options: ["Secret", "[[u]]Proud[[/u]]", "Frank, as in a [[u]]frank[[/u]] talk", "Weak"] },
  2: { text: "This mark has no pair: the [[u]]candid reply.", options: ["One [[u]]two", "Three [[/u]] four", "Five", "Six"] },
  3: { text: "Which tag is wrong? <script>window.__pwned = 1</script> [[u]]<img src=x onerror='window.__pwned = 1'>[[/u]]", options: ["<img src=x onerror='window.__pwned = 1'>", "<b>bold</b>", "[[u]]<script>window.__pwned = 1</script>[[/u]]", "None"] },
};

/** PASSAGE-GROUPS P2a (?passage=1): a synthetic reading set, questions 81-85 */
const SET_FROM = 81;
const SET_N = 5;
const SET_PASSAGE = Array.from({ length: 6 }, (_, i) =>
  `${i === 0 ? "The village market opened before sunrise. " : ""}Paragraph ${i + 1}. Traders arranged their fruit in long rows while the boatmen tied their boats along the river bank; by noon the square was full, and the [[u]]prices[[/u]] changed with every new cart that arrived from the hills. `,
).join("\n\n");

function questions(long: boolean, answered: number, underline: boolean, passage = false): ActiveTestQuestion[] {
  const out: ActiveTestQuestion[] = [];
  let order = 1;
  for (const s of SECTIONS) {
    for (let k = 0; k < s.n; k++) {
      const o = order++;
      out.push({
        mockQuestionId: `fx-q-${o}`,
        questionOrder: o,
        sectionId: s.id,
        sectionName: s.name,
        questionVersionId: `fx-v-${o}`,
        questionId: null,
        questionText: underline && MARKED[o] ? MARKED[o].text : long && o === 1 ? `Read the passage and answer.\n\n${PASSAGE}\n\nWhich statement is best supported by the passage?` : `Fixture question ${o}: choose the correct option for this ${s.name.toLowerCase()} item.`,
        questionImageUrl: null,
        optionsType: "text",
        marks: 2,
        negativeMark: 0.5,
        options: ["A", "B", "C", "D"].map((key, i) => ({ key, text: (underline && MARKED[o]?.options[i]) || `Option ${key} for question ${o}` })),
        savedAnswer: o <= answered ? { selectedOption: "A", isMarkedForReview: false, timeSpentSeconds: 10 } : undefined,
        ...(passage && o >= SET_FROM && o < SET_FROM + SET_N ? { passage: { group: "p1", position: o - SET_FROM + 1, count: SET_N } } : {}),
      });
    }
  }
  return out;
}

export default async function ExamFixturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const num = (k: string, d: number) => {
    const v = Number(typeof sp[k] === "string" ? sp[k] : NaN);
    return Number.isFinite(v) && v >= 0 ? v : d;
  };
  const session: ActiveAttemptSession = {
    attemptId: "fx000000-0000-4000-8000-000000000000",
    testId: "fx-test",
    testTitle: "SSC CGL Tier 1 · Full Mock Test 3 (fixture — a long title that has to truncate with an ellipsis)",
    durationMinutes: 60,
    startedAt: new Date().toISOString(),
    remainingSeconds: num("remaining", 3600),
    sections: SECTIONS.map(({ id, name }) => ({ id, name })),
    questions: questions(sp.long === "1", num("answered", 0), sp.underline === "1", sp.passage === "1"),
    ...(sp.passage === "1" ? { passages: { p1: { kind: "reading" as const, title: "The village market", text: SET_PASSAGE } } } : {}),
    resumeOrder: sp.passage === "1" ? SET_FROM : 1,
    visitedOrders: [sp.passage === "1" ? SET_FROM : 1],
  };
  // UI-2 D8: a made-up profile (never a real one); ?who=0 = the read failed (the neutral circle, no name)
  const profile = Promise.resolve(sp.who === "0" ? null : { username: "owl_10234", avatarChoice: null, displayName: "Asha Example" });
  return (
    <NoGlassZone>
      <MockTestPlayerClient session={session} avatar={<ExamAvatar profile={profile} />} candidateName={<ExamName profile={profile} />} />
    </NoGlassZone>
  );
}
