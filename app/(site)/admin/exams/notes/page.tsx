import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { CoverageService } from "@/services/learning/coverage.service";
import { ExamNoteService, getPublishedExamNote } from "@/services/learning/exam-note.service";
import { loadNoteExtras } from "@/services/learning/exam-notes-view.service";
import { AdminCrumbLabel } from "@/components/admin/admin-crumb-label";
import { ExamNotesEditor } from "@/components/admin/lessons/exam-notes-editor";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";
import type { NoteTopic } from "@/lib/admin/exam-notes-view";

export const metadata: Metadata = { title: "Exam notes", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * CA-7 (design E): the per-exam note of a mapped topic — how it is asked, weightage, PYQ pattern; EN master + HI.
 * ADMIN-UX-7 (design 142): the list of the exam topics first; ?topic=(node id) opens one topic editor (and lang=hi the
 * HI tab). The same server actions, checks and draft / publish rules as before.
 */
export default async function ExamNotesPage({ searchParams }: { searchParams: Promise<{ exam?: string; topic?: string; lang?: string }> }) {
  await requireAdminPage({ permission: "lessons.edit", path: "/admin/exams/notes" }); // admin only
  const { exam } = await searchParams;
  const { topic, lang } = await searchParams;
  const exams = await CoverageService.listExams();
  const list = exams.success ? exams.data : [];
  // ADMIN-UX-5 (decision 137): the shared exam picker — same list (active exams), grouped by category, internal (QA) hidden
  const meta = await loadPickerMeta();
  const offered = toPickerExams(list.map((e) => ({ id: e.id, title: e.title, isActive: true, slug: e.slug })), meta);
  const selectedId = exam && list.some((e) => e.id === exam) ? exam : (offered[0]?.id ?? list[0]?.id ?? null);
  const pickerExams = toPickerExams(list.map((e) => ({ id: e.id, title: e.title, isActive: true, slug: e.slug })), meta, selectedId);
  const [view, notes] = selectedId ? await Promise.all([CoverageService.forExam(selectedId), ExamNoteService.listForExam(selectedId)]) : [null, null];
  const rows = view && view.success ? view.data.coverage.rows : [];
  // ADMIN-UX-7: sections, expected questions and path names — a separate read-only reader (coverage.service untouched)
  const extras = selectedId && view && view.success ? await loadNoteExtras(selectedId, view.data.cycleId, rows.map((r) => r.nodeId)) : null;
  const x = extras && extras.success ? extras.data : null;
  const topics: NoteTopic[] = rows.map((r) => ({
    nodeId: r.nodeId,
    name: r.name,
    path: r.path,
    weightageTier: r.weightageTier,
    pathNames: x?.pathNames[r.nodeId] ?? [],
    expMin: x?.expected[r.nodeId]?.min ?? null,
    expMax: x?.expected[r.nodeId]?.max ?? null,
  }));
  const topicId = topic && topics.some((t) => t.nodeId === topic) ? topic : null;
  // the published English note of the open topic (public read: PUBLISHED only) — the HI prompt carries it
  const english = selectedId && topicId ? await getPublishedExamNote(selectedId, topicId, "en") : null;
  // D4 (owner, ADMIN-UX-7 release): in a topic's editor the top bar's last part names the exam (ADMIN-UX-8's crumb
  // label, rule 134: the path lives in the top bar only — no in-page path); the topic list keeps "Exams / Notes"
  const crumbExam = topicId ? (list.find((e) => e.id === selectedId)?.title ?? null) : null;
  return (
    <>
      {crumbExam && <AdminCrumbLabel label={crumbExam} />}
      <ExamNotesEditor
        exams={pickerExams}
        examId={selectedId}
        topics={topics}
        sections={x ? x.sections : []}
        detailsFailed={Boolean(extras && !extras.success)}
        notes={notes && notes.success ? notes.data : []}
        topicId={topicId}
        initialLang={lang === "hi" ? "hi" : "en"}
        english={english && english.language === "en" ? { meta: english.meta, blocks: english.blocks } : null}
        loadError={!exams.success ? exams.error : view && !view.success ? view.error : notes && !notes.success ? notes.error : null}
      />
    </>
  );
}
