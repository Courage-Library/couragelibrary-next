import Link from "next/link";
import { notFound } from "next/navigation";
import { LessonList } from "@/components/admin/lessons/lesson-list";
import { LessonEditor } from "@/components/admin/lessons/lesson-editor";
import { StudioPageHeader, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import type { LessonEditorContext, LessonEditorData, LessonListData, LessonListRow } from "@/lib/lessons/admin-types";
import type { LessonBlock, LessonMeta } from "@/lib/lessons/blocks";

/**
 * ADMIN-UX-9 test fixture: the REAL Lessons list and lesson editor with made-up data, for the owner's screenshots
 * (decision 127) — WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every row below is invented (fake ids); Save draft / Publish call the real server actions, which
 *     refuse without an admin session (nothing can change)
 * ?view= list (default) | editor (published, nothing changed) | draft (a saved draft, ready to publish) | hindi (no Hindi yet)
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const S = { eng: id(1), qa: id(2), ga: id(3) };

type Seed = [title: string, subject: keyof typeof S, path: string, v: number | null, draft: boolean, hi: LessonListRow["hiState"], exams: string[], updated: string];
const SEED: Seed[] = [
  ["Subject-Verb Agreement", "eng", "English Comprehension › Grammar › Subject-Verb Agreement", 3, true, "NONE", ["SSC CGL", "SSC CHSL", "SSC GD Constable"], "2026-12-13T09:12:00Z"],
  ["Articles", "eng", "English Comprehension › Grammar › Articles", 2, false, "PUBLISHED", ["SSC CGL", "SSC CHSL"], "2026-12-12T11:40:00Z"],
  ["Tenses", "eng", "English Comprehension › Grammar › Tenses", 1, false, "OUTDATED", ["SSC CGL"], "2026-12-11T06:05:00Z"],
  ["Prepositions", "eng", "English Comprehension › Grammar › Prepositions", 1, false, "DRAFT", ["SSC CGL", "SSC CHSL"], "2026-12-10T15:22:00Z"],
  ["Conjunctions", "eng", "English Comprehension › Grammar › Conjunctions", 1, false, "NONE", ["SSC CHSL"], "2026-12-09T08:30:00Z"],
  ["Active and Passive Voice", "eng", "English Comprehension › Grammar › Active and Passive Voice", 2, false, "NONE", ["SSC CGL", "SSC CHSL"], "2026-12-08T12:00:00Z"],
  ["Direct and Indirect Speech", "eng", "English Comprehension › Grammar › Direct and Indirect Speech", 1, false, "NONE", ["SSC CGL"], "2026-12-07T10:10:00Z"],
  ["Synonyms", "eng", "English Comprehension › Vocabulary › Synonyms", 1, false, "NONE", ["SSC CGL", "SSC CHSL", "SSC GD Constable"], "2026-12-06T09:45:00Z"],
  ["Antonyms", "eng", "English Comprehension › Vocabulary › Antonyms", 1, false, "NONE", ["SSC CGL", "SSC CHSL", "SSC GD Constable"], "2026-12-06T09:50:00Z"],
  ["Idioms and Phrases", "eng", "English Comprehension › Vocabulary › Idioms and Phrases", 1, false, "NONE", ["SSC CGL"], "2026-12-05T14:15:00Z"],
  ["One-Word Substitution", "eng", "English Comprehension › Vocabulary › One-Word Substitution", 1, false, "NONE", ["SSC CGL", "SSC CHSL"], "2026-12-05T14:30:00Z"],
  ["Spelling Correction", "eng", "English Comprehension › Vocabulary › Spelling Correction", 1, false, "NONE", [], "2026-12-04T13:00:00Z"],
  ["Cloze Test", "eng", "English Comprehension › Reading › Cloze Test", 1, false, "NONE", ["SSC CGL"], "2026-12-04T07:20:00Z"],
  ["Reading Comprehension", "eng", "English Comprehension › Reading › Reading Comprehension", 1, false, "NONE", ["SSC CGL", "SSC CHSL"], "2026-12-03T16:45:00Z"],
  ["Percentage", "qa", "Quantitative Aptitude › Arithmetic › Percentage", 2, false, "NONE", ["SSC CGL", "SSC GD Constable"], "2026-12-02T10:00:00Z"],
  ["Profit and Loss", "qa", "Quantitative Aptitude › Arithmetic › Profit and Loss", null, true, "NONE", ["SSC CGL"], "2026-12-13T17:05:00Z"],
  ["Indian Constitution", "ga", "General Awareness › Polity › Indian Constitution", 1, false, "NONE", ["SSC GD Constable"], "2026-12-01T09:00:00Z"],
];

function listData(): LessonListData {
  const rows: LessonListRow[] = SEED.map(([title, subject, path, v, draft, hi, exams, updated], i) => ({
    id: id(100 + i),
    title,
    topicPath: path,
    subjectId: S[subject],
    status: v === null ? "DRAFT" : "PUBLISHED",
    publishedVersion: v,
    hasDraft: draft,
    hiState: v === null ? "NONE" : hi,
    usedBy: exams,
    updatedAt: updated,
    isTest: false,
  }));
  rows.push(
    { id: id(200), title: "QA lesson — Divisibility", topicPath: "Quantitative Aptitude › Number System › QA fixture", subjectId: S.qa, status: "PUBLISHED", publishedVersion: 1, hasDraft: false, hiState: "NONE", usedBy: [], updatedAt: "2026-11-30T05:00:00Z", isTest: true },
    { id: id(201), title: "QA – Number System: Divisibility Basics", topicPath: null, subjectId: null, status: "ARCHIVED", publishedVersion: null, hasDraft: false, hiState: "NONE", usedBy: [], updatedAt: "2026-10-29T05:00:00Z", isTest: true },
  );
  return {
    rows,
    subjects: [
      { id: S.eng, name: "English Comprehension", order: 1 },
      { id: S.qa, name: "Quantitative Aptitude", order: 2 },
      { id: S.ga, name: "General Awareness", order: 3 },
    ],
    missing: { total: 214, bySubject: { [S.eng]: 31, [S.qa]: 96, [S.ga]: 87 } },
    examsRead: true,
    reads: 7,
  };
}

const META: LessonMeta = { title: "Subject-Verb Agreement", summary: "Match the verb to its subject: the rules SSC papers test most.", estimated_minutes: 8 };
const BLOCKS = [
  { id: "intro", type: "heading", level: 2, text: "Subject-Verb Agreement" },
  { id: "p1", type: "paragraph", text: "A verb must agree with its subject in **number**: a singular subject takes a singular verb, a plural subject a plural verb." },
  { id: "rules", type: "heading", level: 2, text: "The rules that come up most" },
  { id: "l1", type: "list", ordered: true, items: ["Two subjects joined by *and* take a plural verb.", "With *either … or* / *neither … nor*, the verb follows the nearer subject.", "*Each*, *every* and *one of* take a singular verb."] },
  { id: "t1", type: "table", caption: "Quick reference", headers: ["Subject", "Verb", "Note"], rows: [["The teacher and the student", "are", ""], ["Each of the boys", "has", ""], ["Neither the boys nor the girl", "was", ""]] },
  { id: "trap1", type: "trap", kind: "MISREAD_KEYWORD", text: "*One of the students are late* looks right but is wrong.", why: "The subject is *one*, so the verb is *is*." },
  { id: "qc1", type: "quick_check", prompt: "Choose the correct verb: *The quality of the mangoes ___ good.*", options: [ { id: "a", text: "is", correct: true, feedback: "The subject is *quality*." }, { id: "b", text: "are", correct: false, feedback: "*mangoes* is not the subject." } ] },
] as unknown as LessonBlock[];

function editorData(view: string): { data: LessonEditorData; context: LessonEditorContext } {
  const hi = view === "hindi";
  const draft = view === "draft";
  const document = listData().rows[0];
  return {
    data: {
      document: { id: document.id, slug: "subject-verb-agreement", title: document.title, documentType: "NODE_LESSON", status: "PUBLISHED", accessLevel: "FREE", currentFormat: "BLOCKS", currentVersion: 3, hasDraft: draft, nodeId: id(1001), hiState: "NONE" },
      language: hi ? "hi" : "en",
      source: hi ? "NONE" : draft ? "DRAFT" : "PUBLISHED",
      versionId: hi ? null : draft ? id(9004) : id(9003),
      versionNumber: hi ? null : draft ? 4 : 3,
      meta: hi ? null : META,
      blocks: hi ? null : BLOCKS,
    },
    context: {
      slug: "subject-verb-agreement",
      topicPath: document.topicPath,
      usedBy: document.usedBy,
      publishedVersionNumber: hi ? null : 3,
      nextVersionNumber: 4,
      history: hi
        ? []
        : [
            ...(draft ? [{ versionNumber: 4, state: "DRAFT" as const, at: "2026-12-13T09:12:00Z" }] : []),
            { versionNumber: 3, state: "LIVE" as const, at: "2026-12-10T05:30:00Z" },
            { versionNumber: 2, state: "EARLIER" as const, at: "2026-12-02T08:00:00Z" },
            { versionNumber: 1, state: "EARLIER" as const, at: "2026-11-21T12:15:00Z" },
          ],
    },
  };
}

export default async function LessonsFixturePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { view = "list" } = await searchParams;
  if (view === "editor" || view === "draft" || view === "hindi") {
    const { data, context } = editorData(view);
    return <LessonEditor key={view} data={data} context={context} loadError={null} />;
  }
  return (
    <div className="space-y-5">
      <StudioPageHeader
        title="Lessons"
        description="One lesson per master-tree topic. Open a lesson to edit, check and publish it."
        primary={
          <Link href="/admin/lessons/new" className={studioPrimaryAction}>
            New lesson
          </Link>
        }
        actions={
          <Link href="/admin/prompts" className={studioQuietAction}>
            Prompt templates
          </Link>
        }
      />
      <LessonList data={listData()} />
    </div>
  );
}
