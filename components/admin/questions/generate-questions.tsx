"use client";

import React, { useMemo, useState, useTransition } from "react";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { qfGeneratePromptAction, qfImportAction } from "@/actions/question-factory.actions";
import { QF_MAX_ITEMS_PER_BATCH, QF_MAX_PAYLOAD_BYTES, type QuestionImportResult, type QuestionItemGateReport } from "@/types/question-factory";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { StudioField, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { GoToReview, SquareTag } from "@/components/admin/questions/question-ui";
import { plainMessage } from "@/components/admin/questions/plain-message";
import type { FactoryTaxonomy } from "@/components/admin/questions/taxonomy";
import { cn } from "@/components/ui/cn";
import { UnderlineText } from "@/components/questions/underline-text";

/**
 * ADMIN-UX-11 — Add questions › GENERATE WITH AI. The same mechanism as the old Drafts › Generate + Import: NEW questions
 * for ONE chosen topic and a difficulty mix → the prompt (qfGeneratePromptAction) → the admin pastes the AI's answer →
 * Check (qfImportAction "dry-run": the same five checks) → the result table → "Save N as drafts" (qfImportAction
 * "commit": re-checks on the server and saves only the accepted questions, as drafts). Nothing is published here.
 */
const STEPS = ["Choose", "Copy prompt", "Paste", "Check", "Save"] as const;
/** the five checks in plain words (order = the server's gates) */
export const CHECKS: Array<{ id: string; label: string }> = [
  { id: "GATE_1_SCHEMA", label: "Complete" },
  { id: "GATE_2_SECURITY", label: "Safe text" },
  { id: "GATE_3_TAXONOMY", label: "Right topic" },
  { id: "GATE_4_PROVENANCE", label: "Source" },
  { id: "GATE_5_ANTI_DUPLICATE", label: "Not a duplicate" },
];

function stepNow(hasPrompt: boolean, copied: boolean, raw: string, result: QuestionImportResult | null): number {
  if (result?.status === "IMPORTED") return 4;
  if (result) return 3;
  if (raw.trim()) return 2;
  if (copied || hasPrompt) return 1;
  return 0;
}

/** a starting state — only the screenshot fixture passes one (the real page starts empty) */
export interface GenerateInitial {
  examId?: string;
  subjectId?: string;
  topicId?: string;
  prompt?: string | null;
  raw?: string;
  result?: QuestionImportResult | null;
}

export function GenerateQuestions({ taxonomy, pickerExams, initial }: { taxonomy: FactoryTaxonomy; pickerExams: PickerExam[]; initial?: GenerateInitial }) {
  const [examId, setExamId] = useState(initial?.examId ?? "");
  const [subjectId, setSubjectId] = useState(initial?.subjectId ?? "");
  const [topicId, setTopicId] = useState(initial?.topicId ?? "");
  const [subtopicId, setSubtopicId] = useState("");
  const [mix, setMix] = useState({ easy: 3, medium: 5, hard: 2 });
  const [prompt, setPrompt] = useState<string | null>(initial?.prompt ?? null);
  const [copied, setCopied] = useState(false);
  const [raw, setRaw] = useState(initial?.raw ?? "");
  const [result, setResult] = useState<QuestionImportResult | null>(initial?.result ?? null);
  const [error, setError] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [isPending, startTransition] = useTransition();

  const topics = useMemo(() => taxonomy.topics.filter((t) => t.subjectId === subjectId), [taxonomy.topics, subjectId]);
  const subtopics = useMemo(() => taxonomy.subtopics.filter((s) => s.topicId === topicId), [taxonomy.subtopics, topicId]);
  const count = mix.easy + mix.medium + mix.hard;
  const countValid = count >= 1 && count <= QF_MAX_ITEMS_PER_BATCH;
  const tooLarge = new Blob([raw]).size > QF_MAX_PAYLOAD_BYTES;
  const step = stepNow(!!prompt, copied, raw, result);
  const report = result?.report;
  const accepted = report?.acceptedCount ?? 0;
  const canSave = result?.status === "DRY_RUN" && accepted > 0;

  const setMixValue = (key: keyof typeof mix, value: string) => {
    const n = Math.max(0, Math.min(QF_MAX_ITEMS_PER_BATCH, Math.floor(Number(value) || 0)));
    setMix((m) => ({ ...m, [key]: n }));
    setPrompt(null);
  };

  const build = () => {
    setError(null);
    setPrompt(null);
    setCopied(false);
    startTransition(async () => {
      const res = await qfGeneratePromptAction({ topicId, subtopicId: subtopicId || null, examId: examId || null, difficultyMix: mix, count });
      if (res.success && res.data) setPrompt((res.data as { prompt: string }).prompt);
      else setError(actionErrorMessage(res, "The prompt could not be built."));
    });
  };

  const copy = async () => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
    } catch {
      setShowPrompt(true);
      setError("Copying is blocked in this browser — select the prompt below and copy it.");
    }
  };

  const run = (mode: "dry-run" | "commit") => {
    setError(null);
    startTransition(async () => {
      const res = await qfImportAction(raw, mode);
      if (res.data) setResult(res.data as QuestionImportResult);
      if (!res.success) setError(actionErrorMessage(res, mode === "commit" ? "Nothing was saved." : "The answer could not be checked."));
    });
  };

  return (
    <div className="space-y-4" data-generate-questions="">
      <ol aria-label="Steps" className="flex flex-wrap gap-2 text-[13px]" data-step-bar="">
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === step ? "step" : undefined}
            className={cn("rounded-control border px-3 py-1.5 font-semibold", i === step ? "border-primary-700 bg-primary-50 text-primary-800" : i < step ? "border-line bg-surface text-fg" : "border-line bg-surface text-fg-secondary")}
          >
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <StudioPanel className="space-y-3">
          <h2 className="text-[15px] font-bold text-fg">1. Choose</h2>
          <ExamPicker exams={pickerExams} label="Exam" selectedId={examId} onChange={(v) => { setExamId(v); setPrompt(null); }} />
          <StudioField label="Section" htmlFor="gq-section">
            <select id="gq-section" value={subjectId} onChange={(e) => { setSubjectId(e.target.value); setTopicId(""); setSubtopicId(""); setPrompt(null); }} className={studioControl}>
              <option value="">Choose…</option>
              {taxonomy.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </StudioField>
          <StudioField label="Topic (one per prompt)" htmlFor="gq-topic">
            <select id="gq-topic" value={topicId} disabled={!subjectId} onChange={(e) => { setTopicId(e.target.value); setSubtopicId(""); setPrompt(null); }} className={studioControl}>
              <option value="">Choose…</option>
              {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </StudioField>
          <StudioField label="Subtopic (optional)" htmlFor="gq-subtopic">
            <select id="gq-subtopic" value={subtopicId} disabled={!topicId || subtopics.length === 0} onChange={(e) => { setSubtopicId(e.target.value); setPrompt(null); }} className={studioControl}>
              <option value="">Whole topic</option>
              {subtopics.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </StudioField>
          <fieldset>
            <legend className="mb-1 text-caption font-medium text-cl-slate">How many of each difficulty</legend>
            <div className="grid grid-cols-3 gap-2">
              {(["easy", "medium", "hard"] as const).map((k) => (
                <StudioField key={k} label={k} htmlFor={`gq-mix-${k}`} className="min-w-0 capitalize">
                  <input id={`gq-mix-${k}`} type="number" inputMode="numeric" min={0} max={QF_MAX_ITEMS_PER_BATCH} value={mix[k]} onChange={(e) => setMixValue(k, e.target.value)} className={studioControl} />
                </StudioField>
              ))}
            </div>
            <p className={cn("mt-1 text-[13px]", countValid ? "text-fg-secondary" : "font-semibold text-danger-700")}>
              {count} question{count === 1 ? "" : "s"} (at most {QF_MAX_ITEMS_PER_BATCH})
            </p>
          </fieldset>
          <button type="button" onClick={build} disabled={!topicId || !examId || !countValid || isPending} className={studioQuietAction}>
            {isPending && !prompt ? "Building…" : prompt ? "Build the prompt again" : "Build the prompt"}
          </button>
        </StudioPanel>

        <div className="space-y-4">
          <StudioPanel className="space-y-3">
            <h2 className="text-[15px] font-bold text-fg">2. Copy the prompt</h2>
            {!prompt ? (
              <p className="text-[14px] text-fg-secondary">Choose the exam, topic and mix, then build the prompt. Paste it into any AI chat.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {/* ONE primary at a time: Copy prompt until a check result exists, then "Save N as drafts" */}
                  <button type="button" onClick={copy} className={report ? studioQuietAction : studioPrimaryAction} data-copy-prompt="">
                    {copied ? "Copied ✓" : "Copy prompt"}
                  </button>
                  <button type="button" onClick={() => setShowPrompt((s) => !s)} aria-expanded={showPrompt} className={studioQuietAction}>
                    {showPrompt ? "Hide prompt" : "Show prompt"}
                  </button>
                </div>
                <p className="text-[13px] text-fg-secondary">If the topic or its published questions change, build the prompt again before checking.</p>
                {showPrompt && <textarea readOnly value={prompt} aria-label="Prompt" className={`${studioControl} h-64 py-2 font-mono text-[12px]`} />}
              </>
            )}
          </StudioPanel>

          <StudioPanel className="space-y-3">
            <h2 className="text-[15px] font-bold text-fg">3. Paste the AI&apos;s answer</h2>
            <textarea
              value={raw}
              onChange={(e) => {
                setRaw(e.target.value);
                setResult(null);
              }}
              aria-label="The AI's answer"
              placeholder="Paste the whole answer here (it contains one ```json block)."
              className={`${studioControl} h-48 py-2 font-mono text-[12px]`}
            />
            {tooLarge && <p className="text-[13px] font-semibold text-danger-700">This answer is larger than 200 KB. Ask for fewer questions.</p>}
            <button type="button" onClick={() => run("dry-run")} disabled={!raw.trim() || tooLarge || isPending} className={studioQuietAction}>
              4. Check
            </button>
          </StudioPanel>

          {error && <p role="alert" className="text-[14px] font-semibold text-danger-700">{error}</p>}

          {result?.status === "IMPORTED" && <GoToReview count={result.imported?.length ?? 0} what={(result.imported?.length ?? 0) === 1 ? "question" : "questions"} />}

          {report && result?.status !== "IMPORTED" && (
            <StudioPanel className="space-y-3" aria-live="polite">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-bold text-fg">
                  {accepted} ready · {report.rejectedCount} need fixing
                </h2>
                <button type="button" onClick={() => run("commit")} disabled={!canSave || isPending} className={studioPrimaryAction}>
                  Save {accepted} as drafts
                </button>
              </div>
              {report.errors.length > 0 && (
                <ul className="space-y-0.5 text-[13px] text-danger-700">
                  {report.errors.map((e, i) => <li key={i}>{plainMessage(e)}</li>)}
                </ul>
              )}
              <ResultTable items={report.items} />
              <p className="text-[12.5px] text-fg-secondary">Saving checks everything again on the server and saves only the ready questions, as drafts. Nothing goes live here.</p>
            </StudioPanel>
          )}
        </div>
      </div>
    </div>
  );
}

function ResultTable({ items }: { items: QuestionItemGateReport[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] border-collapse text-left text-[14px]" data-generate-results="">
        <thead className="border-b border-line text-caption font-medium text-cl-slate">
          <tr>
            <th scope="col" className="px-2 py-1.5">#</th>
            <th scope="col" className="px-2 py-1.5">Question</th>
            <th scope="col" className="px-2 py-1.5">Checks</th>
            <th scope="col" className="px-2 py-1.5">Result</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => {
            const stem = it.normalizedItem?.stem ?? "";
            return (
              <tr key={it.index} className="border-b border-line align-top last:border-0">
                <td className="px-2 py-2 text-fg-secondary">{it.index + 1}</td>
                <td className="max-w-[28rem] px-2 py-2">
                  <span className="line-clamp-2 text-fg">{stem ? <UnderlineText text={stem} /> : <span className="text-fg-secondary">(not readable)</span>}</span>
                  {it.errors.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-[13px] text-danger-700">
                      {it.errors.map((e, i) => <li key={i}>{plainMessage(e)}</li>)}
                    </ul>
                  )}
                  {it.warnings.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-[13px] text-warning-800">
                      {it.warnings.map((w, i) => <li key={i}>{plainMessage(w)}</li>)}
                    </ul>
                  )}
                  {it.nearDuplicates.length > 0 && (
                    <p className="mt-1 text-[13px] text-warning-800">Looks like: <UnderlineText text={it.nearDuplicates[0].stemPreview} cut /></p>
                  )}
                </td>
                <td className="px-2 py-2">
                  <ul className="flex flex-wrap gap-1" aria-label="Checks">
                    {CHECKS.map((c) => {
                      const g = it.gates?.[c.id as keyof typeof it.gates];
                      return (
                        <li key={c.id}>
                          <SquareTag tone={!g ? "muted" : g.passed ? "green" : "red"}>
                            {!g ? "–" : g.passed ? "✓" : "✕"} {c.label}
                          </SquareTag>
                        </li>
                      );
                    })}
                  </ul>
                </td>
                <td className="px-2 py-2">
                  <SquareTag tone={it.passed ? "green" : "red"}>{it.passed ? "Ready" : "Needs fixing"}</SquareTag>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
