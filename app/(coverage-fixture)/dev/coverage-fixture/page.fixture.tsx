import { notFound } from "next/navigation";
import { CoverageMatrix } from "@/components/admin/lessons/coverage-matrix";
import type { CoverageExam, CoverageRow, CoverageView } from "@/lib/learning/coverage";
import type { CoverageSection } from "@/lib/learning/coverage-view";
import type { PickerExam } from "@/lib/admin/exam-picker-core";

/**
 * ADMIN-UX-4 test fixture: the REAL /admin/coverage screen with made-up rows, for the owner's screenshots (decision 127) —
 * WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every row below is invented (fake ids); "Launch course" / "Pause course" in the confirms call the
 *     real server action, which refuses without an admin session (nothing can change)
 * ?view= live (default) | paused | none | nosyllabus
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TIERS = ["HIGH_YIELD", "HIGH_YIELD", "CORE", "MODERATE", "HIGH_YIELD", "CORE", "LOW", "OPTIONAL", null] as const;

const SECTIONS: Array<{ title: string; topics: string[]; published: number; hindi: number }> = [
  {
    title: "General Awareness",
    published: 1,
    hindi: 0,
    topics: [
      "National Current Affairs", "Science, Sports and Awards Current Affairs", "Agriculture, Industry and Trade", "Basic Economic Concepts",
      "Money and Banking", "Planning and Economic Reforms", "Public Finance and Taxation", "Indian Geography", "Physical Geography",
      "Ancient Indian History", "Medieval Indian History", "Modern Indian History", "Architecture and Heritage", "Indian Awards",
      "Indian Books and Authors", "Indian Constitution", "Parliament and State Legislatures", "Judiciary", "Panchayati Raj",
      "Physics in Daily Life", "Chemistry in Daily Life", "Human Biology", "Plants and Animals", "Computer Basics",
      "Space and Defence", "Important Days", "Dance and Music", "Festivals of India", "World Geography", "International Organisations",
    ],
  },
  {
    title: "Reasoning",
    published: 0,
    hindi: 0,
    topics: ["Analogy", "Classification", "Series", "Coding-Decoding", "Blood Relations", "Direction Sense", "Syllogism", "Venn Diagrams", "Seating Arrangement", "Order and Ranking", "Mirror and Water Images", "Paper Folding"],
  },
  {
    title: "Quantitative Aptitude",
    published: 0,
    hindi: 0,
    topics: ["Number System", "Percentage", "Profit and Loss", "Ratio and Proportion", "Simple and Compound Interest", "Time and Work", "Time, Speed and Distance", "Algebra", "Geometry", "Mensuration", "Trigonometry", "Data Interpretation"],
  },
  {
    title: "English Comprehension",
    published: 16,
    hindi: 0,
    topics: ["Reading Comprehension", "Cloze Test", "Fill in the Blanks", "Error Spotting", "Sentence Improvement", "Synonyms", "Antonyms", "Idioms and Phrases", "One-Word Substitution", "Spelling Correction", "Active and Passive Voice", "Direct and Indirect Speech", "Para Jumbles", "Narration", "Prepositions", "Articles", "Tenses", "Subject-Verb Agreement", "Conjunctions", "Vocabulary in Context"],
  },
];

function build(): { rows: CoverageRow[]; sections: CoverageSection[] } {
  const rows: CoverageRow[] = [];
  const sections: CoverageSection[] = [];
  let n = 1;
  SECTIONS.forEach((s, si) => {
    const ids: string[] = [];
    s.topics.forEach((name, ti) => {
      const nodeId = id(n);
      // the published ones are the last in master order, so "Missing" leads with real gaps
      const en = ti >= s.topics.length - s.published;
      rows.push({ nodeId, name, path: `s${si}.t${String(ti).padStart(3, "0")}`, nodeType: "TOPIC", weightageTier: TIERS[(n + si) % TIERS.length], en, hi: en && ti < s.hindi, documentId: en ? id(5000 + n) : null });
      ids.push(nodeId);
      n++;
    });
    sections.push({ key: s.title.toLowerCase().replace(/[^a-z0-9]+/g, "-"), title: s.title, order: si + 1, nodeIds: ids });
  });
  return { rows, sections };
}

const PICKER: PickerExam[] = [
  { id: id(900), title: "SSC CGL", isActive: true, categoryId: "c-ssc", categoryName: "SSC", categoryOrder: 1 },
  { id: id(901), title: "SSC CHSL", isActive: true, categoryId: "c-ssc", categoryName: "SSC", categoryOrder: 1 },
  { id: id(902), title: "RRB NTPC", isActive: true, categoryId: "c-rly", categoryName: "Railway", categoryOrder: 2 },
];

export default async function CoverageFixturePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { view: v = "live" } = await searchParams;
  const { rows, sections } = build();
  const en = rows.filter((r) => r.en).length;
  const hi = rows.filter((r) => r.hi).length;
  const pct = (x: number) => Math.round((x / rows.length) * 1000) / 10;
  const launch: CoverageExam["launch"] =
    v === "none" || v === "nosyllabus"
      ? null
      : { status: v === "paused" ? "PAUSED" : "LIVE", launchedAt: "2026-11-20T05:30:00Z", changedAt: "2026-12-04T00:39:00Z", changedBy: "fixture", cycleId: id(950) };
  const exam: CoverageExam = { id: id(900), title: "SSC CGL", slug: "ssc-cgl", launch };
  const view: CoverageView =
    v === "nosyllabus"
      ? { exam, cycleId: null, cycleYear: null, state: "NO_SYLLABUS", coverage: { total: 0, en: 0, hi: 0, enPercent: 0, hiPercent: 0, rows: [], missing: [], excludedInternal: 0 } }
      : {
          exam,
          cycleId: id(950),
          cycleYear: 2026,
          state: "OK",
          coverage: { total: rows.length, en, hi, enPercent: pct(en), hiPercent: pct(hi), rows, missing: rows.filter((r) => !r.en), excludedInternal: 0 },
        };
  return <CoverageMatrix exams={[exam]} pickerExams={PICKER} view={view} sections={sections} lastLessonAt="2026-12-11T20:05:00Z" loadError={null} />;
}
