"use client";

import React, { useMemo, useState, useTransition } from "react";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { createQuestionHierarchyAction } from "@/app/(site)/admin/actions";
import { applySubtopicsAction } from "@/app/(site)/admin/questions/subtopics/actions";
import { qfListReviewQueueAction } from "@/actions/question-factory.actions";
import { QF_MIN_EXPLANATION_CHARS, type QuestionReviewQueueItem } from "@/types/question-factory";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { StudioField, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { QuestionRenderer } from "@/components/ui/domain/question-renderer";
import { GoToReview, chipClass } from "@/components/admin/questions/question-ui";
import type { FactoryTaxonomy } from "@/components/admin/questions/taxonomy";

/**
 * ADMIN-UX-11 — Add questions › TYPE A QUESTION. The EXISTING draft path (createQuestionHierarchyAction → the same five
 * checks → a DRAFT; nothing is published here). A subtopic (required when the exam requires one before publishing)
 * is set in a SECOND call through the existing audited path (owner D6): the new draft is found with the existing
 * review-queue read (newest typed draft of this exam + topic whose text matches) and applySubtopicsAction sets it. If
 * that second step fails the draft stays saved and the form says so, with a retry.
 */
type Option = { key: "A" | "B" | "C" | "D"; text: string };
const EMPTY_OPTIONS: Option[] = [
  { key: "A", text: "" },
  { key: "B", text: "" },
  { key: "C", text: "" },
  { key: "D", text: "" },
];
const DIFFICULTIES = ["easy", "medium", "hard"] as const;
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** the draft just saved: newest typed draft of this exam + topic, created in the last 10 minutes, same text */
export function matchNewDraft(items: QuestionReviewQueueItem[], statement: string, now = Date.now()): QuestionReviewQueueItem | null {
  const want = norm(statement).slice(0, 60);
  return (
    items.find((i) => {
      const age = now - new Date(i.createdAt).getTime();
      const got = norm(i.stemPreview.replace(/…$/, ""));
      return age >= -60_000 && age <= 600_000 && want.length > 0 && (got.startsWith(want) || want.startsWith(got.slice(0, 60)));
    }) ?? null
  );
}

/** ADMIN-UX-12: initialExamId / initialSubjectId come from a pattern section's "Add questions" (resolved on the server) */
export function TypeQuestionForm({ taxonomy, pickerExams, requireSubtopicExamIds, initialExamId = "", initialSubjectId = "" }: { taxonomy: FactoryTaxonomy; pickerExams: PickerExam[]; requireSubtopicExamIds: string[]; initialExamId?: string; initialSubjectId?: string }) {
  const [examId, setExamId] = useState(initialExamId);
  const [subjectId, setSubjectId] = useState(initialSubjectId);
  const [topicId, setTopicId] = useState("");
  const [subtopicId, setSubtopicId] = useState("");
  const [difficulty, setDifficulty] = useState<(typeof DIFFICULTIES)[number]>("medium");
  const [isPyq, setIsPyq] = useState(false);
  const [pyqSource, setPyqSource] = useState("");
  const [pyqYear, setPyqYear] = useState("");
  const [statement, setStatement] = useState("");
  const [options, setOptions] = useState<Option[]>(EMPTY_OPTIONS);
  const [correctKey, setCorrectKey] = useState<string>("");
  const [explanation, setExplanation] = useState("");
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number>(0);
  /** the second step failed: the draft exists, its subtopic is not set yet */
  const [subtopicPending, setSubtopicPending] = useState<{ statement: string; examId: string; topicId: string; subtopicId: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const topics = useMemo(() => taxonomy.topics.filter((t) => t.subjectId === subjectId), [taxonomy.topics, subjectId]);
  const subtopics = useMemo(() => taxonomy.subtopics.filter((s) => s.topicId === topicId), [taxonomy.subtopics, topicId]);
  const subtopicRequired = requireSubtopicExamIds.includes(examId);

  const missing: string[] = [];
  if (!examId) missing.push("the exam");
  if (!topicId) missing.push("a topic");
  if (subtopicRequired && !subtopicId) missing.push("a subtopic (this exam needs one)");
  if (!norm(statement)) missing.push("the question");
  if (options.some((o) => !norm(o.text))) missing.push("all four options");
  if (!correctKey) missing.push("the correct option");
  if (norm(explanation).length < QF_MIN_EXPLANATION_CHARS) missing.push(`an explanation of at least ${QF_MIN_EXPLANATION_CHARS} characters`);
  const ready = missing.length === 0;

  const resetQuestion = () => {
    setStatement("");
    setOptions(EMPTY_OPTIONS);
    setCorrectKey("");
    setExplanation("");
    setPreview(false);
  };

  /** step 2 (owner D6): find the new draft and set its subtopic with the existing path */
  const setSubtopicOfNewDraft = async (p: { statement: string; examId: string; topicId: string; subtopicId: string }): Promise<boolean> => {
    const list = await qfListReviewQueueAction({ origin: "MANUAL", lifecycleStatus: "DRAFT", topicId: p.topicId, examId: p.examId, limit: 10 }).catch(() => null);
    const items = list && list.success && Array.isArray(list.data) ? (list.data as QuestionReviewQueueItem[]) : null;
    const draft = items ? matchNewDraft(items, p.statement) : null;
    if (!draft) return false;
    const res = await applySubtopicsAction([{ questionId: draft.questionId, action: "change", subtopicId: p.subtopicId }]).catch(() => null);
    return !!res && res.success === true;
  };

  const save = (another: boolean) => {
    if (!ready || isPending) return;
    setError(null);
    setSubtopicPending(null);
    const formData = new FormData();
    formData.append("statement", statement);
    formData.append("topicId", topicId);
    formData.append("examId", examId); // EXAM-QUESTION-LINK-1: the question's ONE exam (required)
    formData.append("difficulty", difficulty);
    formData.append("language", "english");
    formData.append("optionsType", "text");
    formData.append("correctOptionKey", correctKey);
    formData.append("explanation", explanation);
    if (isPyq && pyqSource) formData.append("pyqSource", pyqSource);
    if (isPyq && pyqYear) formData.append("pyqYear", pyqYear);
    for (const o of options) formData.append(`opt${o.key}Text`, o.text);

    const step2 = subtopicId ? { statement, examId, topicId, subtopicId } : null;
    startTransition(async () => {
      const res = await createQuestionHierarchyAction(null, formData);
      if (res.error || !res.success) {
        setError(actionErrorMessage(res, "The question could not be saved. Nothing was saved."));
        return;
      }
      setSaved((n) => n + 1);
      if (step2 && !(await setSubtopicOfNewDraft(step2))) setSubtopicPending(step2);
      if (another) resetQuestion();
    });
  };

  const retrySubtopic = () => {
    if (!subtopicPending) return;
    const p = subtopicPending;
    startTransition(async () => {
      if (await setSubtopicOfNewDraft(p)) setSubtopicPending(null);
    });
  };

  return (
    <form
      className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]"
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
      data-type-question=""
    >
      <div className="space-y-4">
        <StudioPanel className="space-y-3">
          <h2 className="text-[15px] font-bold text-fg">Where it belongs</h2>
          <ExamPicker exams={pickerExams} label="Exam" selectedId={examId} onChange={(v) => { setExamId(v); setSubtopicId(""); }} />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <StudioField label="Section" htmlFor="tq-section">
              <select id="tq-section" value={subjectId} onChange={(e) => { setSubjectId(e.target.value); setTopicId(""); setSubtopicId(""); }} className={studioControl}>
                <option value="">Choose…</option>
                {taxonomy.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </StudioField>
            <StudioField label="Topic" htmlFor="tq-topic">
              <select id="tq-topic" value={topicId} disabled={!subjectId} onChange={(e) => { setTopicId(e.target.value); setSubtopicId(""); }} className={studioControl}>
                <option value="">Choose…</option>
                {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </StudioField>
            <StudioField label={subtopicRequired ? "Subtopic (required)" : "Subtopic (optional)"} htmlFor="tq-subtopic">
              <select id="tq-subtopic" value={subtopicId} disabled={!topicId || subtopics.length === 0} onChange={(e) => setSubtopicId(e.target.value)} className={studioControl} aria-required={subtopicRequired}>
                <option value="">{subtopics.length === 0 && topicId ? "No subtopics" : "Choose…"}</option>
                {subtopics.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </StudioField>
          </div>

          <div role="radiogroup" aria-label="Difficulty" className="flex flex-wrap items-center gap-2">
            <span className="text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500">Difficulty</span>
            {DIFFICULTIES.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={difficulty === d} onClick={() => setDifficulty(d)} className={`${chipClass(difficulty === d)} capitalize`}>
                {d}
              </button>
            ))}
          </div>

          <label className="flex min-h-10 items-center gap-2 text-[14px] text-fg">
            <input type="checkbox" checked={isPyq} onChange={(e) => setIsPyq(e.target.checked)} className="size-5" /> From a past paper
          </label>
          {isPyq && (
            <div className="grid grid-cols-2 gap-2">
              <StudioField label="Past paper (exam)" htmlFor="tq-pyq-source">
                <input id="tq-pyq-source" value={pyqSource} onChange={(e) => setPyqSource(e.target.value)} placeholder="e.g. SSC GD" className={studioControl} />
              </StudioField>
              <StudioField label="Year" htmlFor="tq-pyq-year">
                <input id="tq-pyq-year" type="number" inputMode="numeric" value={pyqYear} onChange={(e) => setPyqYear(e.target.value)} placeholder="e.g. 2024" className={studioControl} />
              </StudioField>
            </div>
          )}
        </StudioPanel>

        <StudioPanel className="space-y-3">
          <h2 className="text-[15px] font-bold text-fg">The question</h2>
          <StudioField label="Question" htmlFor="tq-statement">
            <textarea id="tq-statement" value={statement} onChange={(e) => setStatement(e.target.value)} rows={4} className={`${studioControl} py-2`} />
          </StudioField>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500">Options — mark the correct one</legend>
            {options.map((o, idx) => (
              <div key={o.key} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="tq-correct"
                  checked={correctKey === o.key}
                  onChange={() => setCorrectKey(o.key)}
                  aria-label={`Option ${o.key} is correct`}
                  className="size-5 shrink-0"
                />
                <span aria-hidden="true" className="w-4 text-[13px] font-bold text-fg-secondary">{o.key}</span>
                <input
                  value={o.text}
                  aria-label={`Option ${o.key}`}
                  onChange={(e) => setOptions((prev) => prev.map((p, i) => (i === idx ? { ...p, text: e.target.value } : p)))}
                  className={studioControl}
                />
              </div>
            ))}
          </fieldset>
          <StudioField label={`Explanation (at least ${QF_MIN_EXPLANATION_CHARS} characters)`} htmlFor="tq-explanation">
            <textarea id="tq-explanation" value={explanation} onChange={(e) => setExplanation(e.target.value)} rows={3} className={`${studioControl} py-2`} />
          </StudioField>
        </StudioPanel>
      </div>

      <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
        <StudioPanel className="space-y-3">
          <button type="button" onClick={() => setPreview((p) => !p)} aria-expanded={preview} className={studioQuietAction}>
            {preview ? "Hide student preview" : "Preview as student"}
          </button>
          {preview && (
            <div className="rounded-card border border-line p-3" data-type-preview="">
              <QuestionRenderer
                questionNumber={1}
                questionText={statement || "Your question appears here."}
                options={options.map((o) => ({ key: o.key, text: o.text || "…" }))}
                selectedOption={null}
              />
            </div>
          )}
          {!ready && (
            <p className="text-[13px] text-fg-secondary" data-type-missing="">
              Still needed: {missing.join(", ")}.
            </p>
          )}
          {error && <p role="alert" className="text-[14px] font-semibold text-danger-700">{error}</p>}
          {subtopicPending && (
            <div role="alert" className="space-y-2 rounded-control border border-warning-200 bg-warning-50 p-3 text-[14px] text-warning-900" data-subtopic-not-set="">
              <p className="font-semibold">Draft saved — subtopic not set.</p>
              <button type="button" onClick={retrySubtopic} disabled={isPending} className={studioQuietAction}>Try setting the subtopic again</button>
            </div>
          )}
          {saved > 0 && !error && <GoToReview count={saved} what={saved === 1 ? "question" : "questions"} />}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!ready || isPending} className={studioPrimaryAction}>
              {isPending ? "Saving…" : "Save draft"}
            </button>
            <button type="button" onClick={() => save(true)} disabled={!ready || isPending} className={studioQuietAction}>
              Save &amp; add another
            </button>
          </div>
          <p className="text-[12.5px] text-fg-secondary">Saved questions are drafts: they go live only after Review.</p>
        </StudioPanel>
      </div>
    </form>
  );
}
