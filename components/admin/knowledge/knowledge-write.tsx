"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { btnPrimary, btnSecondary, card, field } from "@/components/admin/exam-onboarding/exams-ui";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { generateExamKnowledgePromptAction } from "@/actions/exam-knowledge-prompt.actions";
import { importExamKnowledgeAction } from "@/actions/exam-knowledge-import.actions";
import { EXAM_PROMPT_CONTRACT_VERSION, type ExamFiveGateValidationResult, type ExamModuleKey } from "@/types/exam-knowledge";
import { GATE_LABELS, docHref, writeHref } from "@/lib/admin/knowledge-view";
import { CycleSelect } from "./cycle-select";
import { KnowledgePill, KnowledgeTabs, Notice, btnGhost } from "./knowledge-ui";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";

/**
 * ADMIN-UX-6 · screen 2 "Write" — three steps: 1 Choose (exam picker, cycle, module) · 2 Copy the prompt · 3 Paste the
 * answer → "Check & save draft". The same two actions as before, unchanged: generateExamKnowledgePromptAction (prompt +
 * context hash) and importExamKnowledgeAction (all 5 validation gates, MDX / URL sanitising and the duplicate check run on
 * the server; the result is ALWAYS a draft — nothing is published). The gate results are shown as 5 plain-word checks.
 * One blue primary at a time: "Copy prompt" until the prompt is copied or an answer is pasted, then "Check & save draft".
 */
export interface WriteModule {
  key: string;
  title: string;
  /** false: the module cannot be written for this exam / cycle (e.g. it needs a cycle) */
  writable: boolean;
  reason: string | null;
}

export function KnowledgeWrite({
  pickerExams,
  exam,
  cycles,
  cycleId,
  cycleYear,
  modules,
  moduleKey,
  queueCount,
}: {
  pickerExams: PickerExam[];
  exam: { id: string; name: string; slug: string } | null;
  cycles: Array<{ id: string; year: number }>;
  cycleId: string | null;
  cycleYear: number | null;
  modules: WriteModule[];
  moduleKey: string | null;
  queueCount: number;
}) {
  const router = useRouter();
  const moduleSelectId = useId();
  const answerId = useId();
  const chosen = modules.find((m) => m.key === moduleKey && m.writable) ?? null;

  const [prompt, setPrompt] = useState<string | null>(null);
  const [contextHash, setContextHash] = useState("");
  const [promptError, setPromptError] = useState<string | null>(null);
  const [loadingPrompt, setLoadingPrompt] = useState(false);
  const [showFull, setShowFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const [answer, setAnswer] = useState("");
  const [checking, setChecking] = useState(false);
  const [validation, setValidation] = useState<ExamFiveGateValidationResult | null>(null);
  const [saved, setSaved] = useState<{ versionId: string; versionNumber: number } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const loadPrompt = useCallback(async () => {
    if (!exam || !chosen) return;
    setLoadingPrompt(true);
    setPromptError(null);
    setPrompt(null);
    try {
      const res = await generateExamKnowledgePromptAction({
        examId: exam.id,
        examCycleId: cycleId || undefined,
        moduleKey: chosen.key as ExamModuleKey,
        language: "en",
      });
      if (res.success && res.data) {
        setPrompt(res.data.promptText);
        setContextHash(res.data.contextHash || "");
      } else setPromptError(actionErrorMessage(res, "The prompt could not be made."));
    } catch {
      setPromptError("The prompt could not be made.");
    } finally {
      setLoadingPrompt(false);
    }
  }, [exam, chosen, cycleId]);

  useEffect(() => {
    setCopied(false);
    setValidation(null);
    setSaved(null);
    setImportError(null);
    void loadPrompt();
  }, [loadPrompt]);

  const copy = async () => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
    } catch {
      setShowFull(true); // clipboard refused: show it so it can be selected by hand
    }
  };

  const check = async () => {
    if (!exam || !chosen || !answer.trim()) return;
    setChecking(true);
    setImportError(null);
    setSaved(null);
    try {
      const res = await importExamKnowledgeAction({
        rawInput: answer,
        expectedTarget: {
          examId: exam.id,
          examSlug: exam.slug,
          examName: exam.name,
          examCycleId: cycleId || undefined,
          cycleYear: cycleYear ?? undefined,
          moduleKey: chosen.key as ExamModuleKey,
          language: "en",
          promptContractVersion: EXAM_PROMPT_CONTRACT_VERSION,
        },
        expectedContextHash: contextHash,
        externalAiTool: "MANUAL_IMPORT",
      });
      if (res.data?.validation) setValidation(res.data.validation);
      if (res.success && res.data?.status === "IMPORTED" && res.data.versionId) {
        setSaved({ versionId: res.data.versionId, versionNumber: res.data.versionNumber ?? 1 });
        setAnswer("");
        router.refresh();
      } else if (res.data?.status === "DUPLICATE") {
        setImportError(`This exact answer is already saved as v${res.data.versionNumber}.`);
        if (res.data.versionId) setSaved({ versionId: res.data.versionId, versionNumber: res.data.versionNumber ?? 1 });
      } else {
        setImportError(res.data?.errorMessage || actionErrorMessage(res, "The answer did not pass the checks. Nothing was saved."));
      }
    } catch {
      setImportError("The answer could not be checked. Nothing was saved.");
    } finally {
      setChecking(false);
    }
  };

  const answerFirst = copied || answer.trim().length > 0;
  const step1Done = Boolean(exam && chosen);

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-10" data-knowledge-screen="write">
      <KnowledgeTabs current="write" queueCount={queueCount} />
      <StudioPageHeader title="Write a guide" description="Three steps. The answer is checked and saved as a draft — nothing is published." />

      <div className="grid min-w-0 gap-3 lg:grid-cols-3">
        {/* 1 · Choose */}
        <section className={cn(card, "flex min-w-0 flex-col gap-2 p-4")} aria-labelledby="kw-1" data-write-step="choose">
          <StepNum n={1} done={step1Done} />
          <h2 id="kw-1" className="font-heading text-h3 font-semibold text-cl-charcoal">
            1 · Choose
          </h2>
          {exam ? (
            <>
              <div className="min-w-0" data-knowledge-picker="">
                <ExamPicker exams={pickerExams} selectedId={exam.id} action="/admin/knowledge/write" param="examId" label="Exam" />
              </div>
              <CycleSelect screen="write" examId={exam.id} cycles={cycles} selected={cycleId} extra={moduleKey ? { moduleKey } : {}} />
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={moduleSelectId} className="text-caption font-medium text-cl-slate">
                  Module
                </label>
                <select
                  id={moduleSelectId}
                  className={field}
                  value={chosen?.key ?? ""}
                  onChange={(e) => router.push(writeHref({ examId: exam.id, cycleId, moduleKey: e.target.value }))}
                  data-write-module=""
                >
                  <option value="">Choose a module…</option>
                  {modules.map((m) => (
                    <option key={m.key} value={m.key} disabled={!m.writable}>
                      {m.title}
                      {m.reason ? ` — ${m.reason}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <p className="text-body-sm text-cl-slate">Add an exam first.</p>
          )}
        </section>

        {/* 2 · Copy the prompt */}
        <section className={cn(card, "flex min-w-0 flex-col gap-2 p-4")} aria-labelledby="kw-2" data-write-step="prompt">
          <StepNum n={2} done={copied} />
          <h2 id="kw-2" className="font-heading text-h3 font-semibold text-cl-charcoal">
            2 · Copy the prompt
          </h2>
          {!chosen ? (
            <p className="text-body-sm text-cl-slate">Choose an exam and a module first.</p>
          ) : loadingPrompt ? (
            <p className="text-body-sm text-cl-slate" role="status">
              Making the prompt…
            </p>
          ) : promptError ? (
            <Notice kind="error">{promptError}</Notice>
          ) : prompt ? (
            <>
              <pre
                className={cn(
                  "min-w-0 overflow-hidden whitespace-pre-wrap break-words rounded-control bg-cl-charcoal p-3 font-mono text-caption leading-relaxed text-cl-white",
                  showFull ? "max-h-[28rem] overflow-y-auto" : "h-24",
                )}
                tabIndex={showFull ? 0 : -1}
                aria-label="Prompt"
                data-write-prompt=""
              >
                {prompt}
              </pre>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={answerFirst || saved ? btnSecondary : btnPrimary} onClick={copy} data-write-copy="">
                  {copied ? (
                    <>
                      <Check aria-hidden="true" className="size-4" /> Copied
                    </>
                  ) : (
                    "Copy prompt"
                  )}
                </button>
                <button type="button" className={btnGhost} onClick={() => setShowFull((s) => !s)} aria-expanded={showFull}>
                  {showFull ? "Fold prompt" : "Show full prompt"}
                </button>
              </div>
              <p className="text-caption text-cl-slate">Paste it into ChatGPT, Claude, Gemini or Perplexity, then copy the JSON answer.</p>
            </>
          ) : null}
        </section>

        {/* 3 · Paste the answer */}
        <section className={cn(card, "flex min-w-0 flex-col gap-2 p-4")} aria-labelledby="kw-3" data-write-step="answer">
          <StepNum n={3} done={Boolean(saved)} />
          <h2 id="kw-3" className="font-heading text-h3 font-semibold text-cl-charcoal">
            3 · Paste the answer
          </h2>
          <label htmlFor={answerId} className="sr-only">
            The JSON answer
          </label>
          <textarea
            id={answerId}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="Paste the JSON answer here…"
            disabled={!chosen || !prompt}
            className="focus-ring min-h-28 w-full rounded-control border border-cl-line bg-cl-white p-2.5 font-mono text-caption text-cl-charcoal disabled:bg-cl-cloud"
            data-write-answer=""
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-caption tabular-nums text-cl-slate">{answer.length.toLocaleString("en-IN")} characters</span>
            <button
              type="button"
              className={answerFirst && !saved ? btnPrimary : btnSecondary}
              disabled={!answer.trim() || checking || !chosen || !prompt}
              aria-busy={checking}
              onClick={check}
              data-write-check=""
            >
              {checking ? "Checking…" : "Check & save draft"}
            </button>
          </div>
        </section>
      </div>

      {(validation || importError || saved) && (
        <section className={cn(card, "flex min-w-0 flex-col gap-3 px-4 py-3.5")} aria-label="Check result" data-write-result="">
          {validation && (
            <ul className="grid min-w-0 grid-cols-1 gap-1.5 sm:grid-cols-5" data-write-gates="">
              {GATE_LABELS.map((g) => {
                const r = validation.gates[g.key];
                const status = r?.status ?? "FAIL";
                return (
                  <li key={g.key} className="rounded-badge border border-cl-line p-2 text-caption" data-gate={g.key} data-gate-status={status}>
                    <b className={cn("block", status === "PASS" ? "text-success-800" : status === "WARNING" ? "text-cl-charcoal" : "text-danger-800")}>
                      {status === "PASS" ? "✓ Pass" : status === "WARNING" ? "! Check" : "✕ Failed"}
                    </b>
                    {g.label}
                    {status !== "PASS" && r?.errors?.[0] && <span className="mt-1 block text-cl-slate">{r.errors[0]}</span>}
                    {status === "WARNING" && !r?.errors?.[0] && r?.warnings?.[0] && <span className="mt-1 block text-cl-slate">{r.warnings[0]}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {importError && <Notice kind="error">{importError}</Notice>}
          {saved && (
            <div className="flex flex-wrap items-center gap-2.5">
              <KnowledgePill kind="draft">Draft saved · v{saved.versionNumber}</KnowledgePill>
              <span className="text-caption text-cl-slate">
                {validation?.overallOutcome === "PASS" ? "All 5 checks passed. " : ""}Not visible to students.
              </span>
              <Link href={docHref(saved.versionId)} className={cn(btnPrimary, "sm:ml-auto")} data-write-open="">
                Open draft
              </Link>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function StepNum({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid size-7 place-items-center rounded-full text-caption font-semibold", done ? "bg-success-50 text-success-800" : "bg-cl-blue-tint text-cl-blue-text")}
    >
      {done ? <Check className="size-4" /> : n}
    </span>
  );
}
