import { notFound } from "next/navigation";
import { Container } from "@/components/ui/layout";
import { PRACTICE_SET_CONTAINER_STYLE } from "@/lib/practice/set-layout";
import { PracticeRunner } from "@/components/practice/practice-runner";
import { MistakeDrillRunner } from "@/components/mistakes/mistake-drill-runner";
import type { PracticeQuestion } from "@/lib/practice/engine";
import type { DrillQuestion } from "@/services/mistake.service";
import type { PassageInfo } from "@/lib/assessment/passage-groups";

/**
 * PASSAGE-GROUPS P2b screenshot fixture — exists ONLY in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions),
 * never in a deployed build (and 404 on production even then). Synthetic data with fake ids: no sign-in, no database read
 * or write, no personal data. Shots: docs/design/screens/passage-groups-p2b/ (local only).
 *   ?screen=practice  topic practice with a reading set (passage column from 1280 px, passage first below) + a single
 *   ?screen=ml        Memory Lock: one set question, "Show the passage" folded
 *   ?screen=drill     the mistake drill: one set question, "Show the passage" folded
 */
export const dynamic = "force-dynamic";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const PASSAGE: PassageInfo = {
  kind: "reading",
  title: "The village market",
  text:
    "Every Thursday the square outside the old temple fills with stalls. Farmers bring vegetables before sunrise, potters set out rows of clay lamps, and a tailor works a hand-cranked machine under a neem tree.\n\n" +
    "Prices are rarely written down. A buyer and a seller agree on a figure after a short, good-humoured argument, and regular customers are often given a little extra.\n\n" +
    "In recent years a few stalls have begun to accept payments by phone, but most of the trade is still in cash, and the market closes when the light fails.",
};

const opts = (a: string, b: string, c: string, d: string) => [
  { key: "A", text: a, imageUrl: null },
  { key: "B", text: b, imageUrl: null },
  { key: "C", text: c, imageUrl: null },
  { key: "D", text: d, imageUrl: null },
];
const pq = (n: number, text: string, o: PracticeQuestion["options"], passage: PracticeQuestion["passage"]): PracticeQuestion => ({
  questionId: ID(200 + n),
  versionId: ID(300 + n),
  language: "en",
  text,
  imageUrl: null,
  options: o,
  topicId: ID(400 + (passage ? 1 : 2)),
  pyqTag: null,
  alternates: [],
  passage,
});

const SET: PracticeQuestion[] = [
  pq(1, "When is the market held?", opts("Every day", "On Mondays", "On Thursdays", "Once a month"), { group: "p1", position: 1, count: 3 }),
  pq(2, "How are prices usually settled?", opts("From a printed list", "By agreement after bargaining", "By the temple office", "By weight only"), { group: "p1", position: 2, count: 3 }),
  pq(3, "Which change does the passage mention?", opts("A new road", "Payments by phone", "Night opening", "Fixed prices"), { group: "p1", position: 3, count: 3 }),
  pq(4, "Choose the word closest in meaning to ABUNDANT.", opts("Scarce", "Plentiful", "Hidden", "Costly"), null),
];
const TOPICS = { [ID(401)]: "Reading comprehension", [ID(402)]: "Synonyms" };

const DRILL: DrillQuestion[] = [
  {
    vault_id: ID(501),
    question_id: ID(202),
    question_version_id: ID(302),
    question_text: "How are prices usually settled?",
    primary_cognitive_type_id: ID(601),
    consecutive_correct: 0,
    options: ["From a printed list", "By agreement after bargaining", "By the temple office", "By weight only"].map((t, i) => ({
      id: ID(700 + i),
      option_key: "ABCD"[i],
      content_text: t,
      option_order: i,
    })),
    passage: PASSAGE,
  },
];

export default async function PracticeSetFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string }> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { screen } = await searchParams;
  if (screen === "drill") {
    return (
      <div data-no-glass="" data-practice-set-fixture="drill" className="py-8 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto min-h-[calc(100vh-4rem)]">
        <MistakeDrillRunner drillId={ID(800)} initialQuestions={DRILL} />
      </div>
    );
  }
  if (screen === "ml") {
    return (
      <Container className="flex max-w-3xl flex-col gap-6 py-8 lg:py-10" data-practice-set-fixture="ml">
        <header className="flex flex-col gap-1">
          <p className="text-body-sm font-semibold text-fg-secondary">Memory Lock</p>
          <h1 className="text-h1 font-bold text-fg">Today&apos;s revision</h1>
        </header>
        <PracticeRunner
          setId={ID(900)}
          mode="TOPIC"
          title="Today's revision"
          questions={[{ ...SET[1], passage: { group: "p1", position: 1, count: 1 } }]}
          passages={{ p1: PASSAGE }}
          topicNames={TOPICS}
          articles={{}}
          againHref="/memory-lock"
          nextTopicHref={null}
          chooseHref="/memory-lock"
          memoryLock={{ sessionId: ID(901), endHref: "/memory-lock" }}
        />
      </Container>
    );
  }
  return (
    <Container className="flex max-w-3xl flex-col gap-6 py-8 lg:py-10" style={PRACTICE_SET_CONTAINER_STYLE} data-practice-set-fixture="practice">
      <header className="flex flex-col gap-1">
        <p className="text-body-sm font-semibold text-fg-secondary">Topic practice</p>
        <h1 className="text-h1 font-bold text-fg">Reading comprehension</h1>
      </header>
      <PracticeRunner
        setId={ID(902)}
        mode="TOPIC"
        title="Reading comprehension"
        questions={SET}
        passages={{ p1: PASSAGE }}
        topicNames={TOPICS}
        articles={{}}
        againHref="/practice"
        nextTopicHref={null}
        chooseHref="/practice"
      />
    </Container>
  );
}
