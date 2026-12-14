import { notFound } from "next/navigation";
import { ExamNotesEditor } from "@/components/admin/lessons/exam-notes-editor";
import type { NoteTopic, NoteVersionRow } from "@/lib/admin/exam-notes-view";
import type { CoverageSection } from "@/lib/learning/coverage-view";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import type { LessonBlock } from "@/lib/lessons/blocks";

/**
 * ADMIN-UX-7 test fixture: the REAL /admin/exams/notes screen with made-up topics and notes, for the owner's screenshots
 * — WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every row below is invented (fake ids); Copy prompt / Check & save draft / Publish call the real
 *     server actions, which refuse without an admin session (nothing can change)
 * ?view= list (default) | editor (English, nothing written) | draft (a draft saved earlier) | saved (just saved: check
 * result + preview) | hindi (English published, the Hindi tab)
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EXAM = id(900);
const TIERS = ["HIGH_YIELD", "CORE", "HIGH_YIELD", "MODERATE", "CORE", "LOW", "HIGH_YIELD", "OPTIONAL", null] as const;

const SECTIONS_IN: Array<{ title: string; topics: Array<[string, string[]]> }> = [
  {
    title: "General Awareness",
    topics: [
      ["Fundamental Rights", ["Polity", "Constitution"]],
      ["Directive Principles", ["Polity", "Constitution"]],
      ["Parliament", ["Polity", "Union Government"]],
      ["Money and Banking", ["Economy", "Money"]],
      ["Public Finance and Taxation", ["Economy", "Fiscal Policy"]],
      ["Indian Rivers", ["Geography", "Indian Geography"]],
      ["Monsoon", ["Geography", "Climate"]],
      ["Mughal Empire", ["History", "Medieval India"]],
      ["Revolt of 1857", ["History", "Modern India"]],
      ["Human Digestive System", ["Science", "Biology"]],
      ["Laws of Motion", ["Science", "Physics"]],
      ["Acids, Bases and Salts", ["Science", "Chemistry"]],
      ["National Parks", ["Geography", "Environment"]],
      ["Important Days", ["Static GK", "Days and Events"]],
      ["Indian Awards", ["Static GK", "Awards"]],
      ["Computer Basics", ["Science", "Computers"]],
      ["Classical Dances", ["Art and Culture", "Dance"]],
      ["Panchayati Raj", ["Polity", "Local Government"]],
    ],
  },
  {
    title: "Quantitative Aptitude",
    topics: [
      ["Percentage", ["Quantitative Aptitude", "Arithmetic"]],
      ["Profit and Loss", ["Quantitative Aptitude", "Arithmetic"]],
      ["Time and Work", ["Quantitative Aptitude", "Arithmetic"]],
      ["Mensuration", ["Quantitative Aptitude", "Geometry"]],
      ["Trigonometry", ["Quantitative Aptitude", "Advanced Maths"]],
      ["Data Interpretation", ["Quantitative Aptitude", "Data"]],
    ],
  },
  {
    title: "Reasoning",
    topics: [
      ["Analogy", ["Reasoning", "Verbal"]],
      ["Coding-Decoding", ["Reasoning", "Verbal"]],
      ["Syllogism", ["Reasoning", "Logical"]],
      ["Blood Relations", ["Reasoning", "Verbal"]],
    ],
  },
];

function build(): { topics: NoteTopic[]; sections: CoverageSection[] } {
  const topics: NoteTopic[] = [];
  const sections: CoverageSection[] = [];
  let n = 1;
  SECTIONS_IN.forEach((s, si) => {
    const ids: string[] = [];
    s.topics.forEach(([name, pathNames], ti) => {
      const nodeId = id(n);
      const exp = n % 3 === 0 ? null : { min: 1 + (n % 2), max: 2 + (n % 3) };
      topics.push({ nodeId, name, path: `s${si}.t${String(ti).padStart(3, "0")}`, weightageTier: TIERS[(n + si) % TIERS.length], pathNames, expMin: exp?.min ?? null, expMax: exp?.max ?? null });
      ids.push(nodeId);
      n++;
    });
    sections.push({ key: s.title.toLowerCase().replace(/[^a-z0-9]+/g, "-"), title: s.title, order: si + 1, nodeIds: ids });
  });
  return { topics, sections };
}

const row = (n: number, language: "en" | "hi", status: "DRAFT" | "PUBLISHED", version = 1): NoteVersionRow => ({
  id: id(7000 + n * 10 + version + (language === "hi" ? 5 : 0)),
  nodeId: id(n),
  language,
  version,
  status,
  title: "fixture",
  publishedAt: status === "PUBLISHED" ? "2026-12-10T06:00:00Z" : null,
  updatedAt: "2026-12-13T06:00:00Z",
});
// topic 1 (Fundamental Rights): both published · 3: EN published, HI missing · 4: EN draft · 6: EN published + HI draft ·
// 11, 19: EN published · 13: EN draft
const NOTES: NoteVersionRow[] = [
  row(1, "en", "PUBLISHED"), row(1, "hi", "PUBLISHED"), row(3, "en", "PUBLISHED"), row(4, "en", "DRAFT", 2), row(6, "en", "PUBLISHED"), row(6, "hi", "DRAFT"),
  row(11, "en", "PUBLISHED"), row(13, "en", "DRAFT"), row(19, "en", "PUBLISHED"),
];

const BLOCKS: LessonBlock[] = [
  { id: "how-h", type: "heading", level: 2, text: "How SSC CGL asks Public Finance and Taxation" },
  { id: "how-p", type: "paragraph", text: "Usually one or two direct questions per shift: the Budget, direct and indirect taxes, GST and deficits." },
  { id: "pattern", type: "list", ordered: false, items: ["Asked in most recent papers", "Mostly easy, fact-based", "Watch the tax names in the options"] },
  { id: "tip", type: "callout", variant: "TIP", title: "Exam tip", text: "Learn the deficit definitions as a group: they cover most of these questions." },
] as LessonBlock[];

const PICKER: PickerExam[] = [
  { id: EXAM, title: "SSC CGL", isActive: true, categoryId: "c-ssc", categoryName: "SSC", categoryOrder: 1 },
  { id: id(901), title: "SSC CHSL", isActive: true, categoryId: "c-ssc", categoryName: "SSC", categoryOrder: 1 },
  { id: id(902), title: "RRB NTPC", isActive: true, categoryId: "c-rly", categoryName: "Railway", categoryOrder: 2 },
];

export default async function NotesFixturePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { view = "list" } = await searchParams;
  const { topics, sections } = build();
  const topicId = view === "editor" || view === "saved" ? id(5) : view === "draft" ? id(4) : view === "hindi" ? id(3) : null;
  return (
    <ExamNotesEditor
      exams={PICKER}
      examId={EXAM}
      topics={topics}
      sections={sections}
      detailsFailed={false}
      notes={view === "saved" ? [...NOTES, row(5, "en", "DRAFT")] : NOTES}
      topicId={topicId}
      initialLang={view === "hindi" ? "hi" : "en"}
      english={view === "hindi" ? { meta: { title: "Parliament in SSC CGL", summary: "How it is asked." }, blocks: BLOCKS } : null}
      initialSaved={view === "saved" ? { version: 1, meta: { title: "Public Finance and Taxation in SSC CGL", summary: "How it is asked." }, blocks: BLOCKS, notice: null } : undefined}
      loadError={null}
    />
  );
}
