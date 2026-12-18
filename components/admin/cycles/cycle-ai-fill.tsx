"use client";

import React, { useEffect, useState, type RefObject } from "react";
import { Sparkles } from "lucide-react";
import { btnSecondary, field, pillDraft } from "@/components/admin/exam-onboarding/exams-ui";
import { cn } from "@/components/ui/cn";
import { renderCyclePrompt, type SavedCycle } from "@/lib/admin/cycle-ai-prompt";
import { orderFlags, parseCycleReply } from "@/lib/admin/cycle-ai-parse";
import { AI_DATE_FIELDS } from "@/lib/admin/cycle-ai-prompt";
import type { CycleAiExam } from "@/lib/admin/cycle-ai-sources";

/**
 * CYCLE-AI-PREFILL (owner, 2026-12-18): "Fill from AI" inside the Add / Edit cycle panel.
 *   1. Copy the prompt (built here, in the browser, from the owner's template — lib/admin/cycle-ai-prompt.ts).
 *   2. The owner runs it in an external AI with web search and pastes the whole answer.
 *   3. "Fill the form" puts the values INTO THE INPUTS only. Nothing is sent: every button here is type="button", there
 *      is no server call, and the form is saved only by the existing Add cycle / Save changes button (same action, same
 *      server validation). Pasted text is shown as plain text only (React text), never as HTML.
 */
export type AiMark = { kind: "ai"; quote: string | null; url: string | null; tentative: boolean; flags: string[]; link?: boolean } | { kind: "not-official" };

export interface AiFillResult {
  marks: Record<string, AiMark>;
  notes: string | null;
  tentative: boolean;
  filled: number;
}

const DATE_NAMES = AI_DATE_FIELDS.map(([, n]) => n);

/** the exam the form will save for: the panel's exam picker (Add) or the cycle's exam (Edit) */
function useFormExamId(formRef: RefObject<HTMLFormElement | null>, fixedId: string | null): string | null {
  const read = () => {
    const f = formRef.current;
    const v = f ? new FormData(f).get("categoryId") : null;
    return typeof v === "string" && v ? v : null;
  };
  const [id, setId] = useState<string | null>(fixedId);
  useEffect(() => {
    if (fixedId) {
      setId(fixedId);
      return;
    }
    const f = formRef.current;
    if (!f) return;
    const sync = () => setId(read());
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(f, { subtree: true, childList: true, attributes: true, attributeFilter: ["value"] });
    f.addEventListener("change", sync);
    return () => {
      mo.disconnect();
      f.removeEventListener("change", sync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formRef, fixedId]);
  return id;
}

export function CycleAiFill({
  formRef,
  fixedExamId,
  aiExams,
  todayIst,
  saved,
  onFilled,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  /** Edit: the cycle's exam; Add: null (the panel's exam picker decides) */
  fixedExamId: string | null;
  aiExams: Record<string, CycleAiExam>;
  todayIst: string;
  saved: SavedCycle | null;
  onFilled: (r: AiFillResult) => void;
}) {
  const examId = useFormExamId(formRef, fixedExamId);
  const exam = examId ? aiExams[examId] ?? null : null;
  const enabled = Boolean(exam?.domains?.length);
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [paste, setPaste] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // another exam chosen in the panel → the old prompt is not for it
  useEffect(() => {
    setPrompt(null);
    setCopied(null);
  }, [examId]);

  const formYear = (): number | null => {
    const v = formRef.current ? new FormData(formRef.current).get("cycleYear") : null;
    const s = typeof v === "string" ? v.trim() : "";
    return /^\d{4}$/.test(s) && Number(s) >= 2000 && Number(s) <= 2100 ? Number(s) : null;
  };

  const makePrompt = (): string | null => {
    setError(null);
    if (!exam?.domains?.length) return null;
    const year = formYear();
    if (year === null) {
      setError("Enter the recruitment year first.");
      return null;
    }
    const p = renderCyclePrompt({ examFullName: exam.fullName, examShortName: exam.shortName, conductingBody: exam.body, cycleYear: year, domains: exam.domains, todayIst, saved });
    setPrompt(p);
    return p;
  };

  const copy = async () => {
    const p = makePrompt();
    if (!p) return;
    try {
      await navigator.clipboard.writeText(p);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };

  const fill = () => {
    setError(null);
    setDone(null);
    const form = formRef.current;
    const year = formYear();
    if (!form || !exam?.domains?.length) return;
    if (year === null) {
      setError("Enter the recruitment year first. Nothing was filled.");
      return;
    }
    const r = parseCycleReply(paste, { examShortName: exam.shortName, cycleYear: year, domains: exam.domains });
    if (!r.ok) {
      setError(r.message);
      return;
    }
    const marks: Record<string, AiMark> = {};
    const filledNames = new Set<string>();
    for (const f of r.fills) {
      const el = form.elements.namedItem(f.name);
      if (!(el instanceof HTMLInputElement)) continue;
      if (f.status === "filled" && f.value !== null) {
        el.value = f.value; // the input only — nothing is submitted
        filledNames.add(f.name);
        marks[f.name] = { kind: "ai", quote: f.quote, url: f.url, tentative: f.tentative, flags: [], link: f.key === "official_notice_url" };
      } else {
        marks[f.name] = { kind: "not-official" };
      }
    }
    // the date order over the form as it is now; flags only warn (the save's validation decides)
    const values: Record<string, string> = {};
    for (const n of DATE_NAMES) {
      const el = form.elements.namedItem(n);
      values[n] = el instanceof HTMLInputElement ? el.value : "";
    }
    for (const [n, msgs] of Object.entries(orderFlags(values, filledNames))) {
      const m = marks[n];
      if (m?.kind === "ai") m.flags = msgs;
    }
    onFilled({ marks, notes: r.notes, tentative: r.anyTentativeDate, filled: filledNames.size });
    setDone(
      filledNames.size === 0
        ? "No field was filled: the answer had no value from an official source. Nothing is saved."
        : `Filled ${filledNames.size} field${filledNames.size === 1 ? "" : "s"}. Check them; nothing is saved until you click ${saved ? "Save changes" : "Add cycle"}.`,
    );
  };

  return (
    <section className="rounded-card border border-line bg-white p-3" data-cycle-ai="" aria-label="Fill from AI">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnSecondary} onClick={() => setOpen((o) => !o)} disabled={!enabled} aria-expanded={enabled ? open : undefined} data-cycle-ai-open="">
          <Sparkles aria-hidden="true" className="size-4" /> Fill from AI
        </button>
        {!enabled && (
          <span className="text-[13px] text-fg-secondary" data-cycle-ai-off="">
            {examId ? "Add this exam's official website first" : "Choose an exam first"}
          </span>
        )}
      </div>
      {enabled && open && exam && (
        <div className="mt-3 grid gap-3 text-[14px]" data-cycle-ai-panel="">
          <ol className="list-decimal space-y-1 pl-5 text-[13px] text-fg-secondary">
            <li>Copy the prompt into an AI chat that can search the web.</li>
            <li>Paste its whole answer below and click Fill the form.</li>
            <li>Check every filled field. Nothing is saved until you click {saved ? "Save changes" : "Add cycle"}.</li>
          </ol>
          <p className="text-[13px] text-fg-secondary">
            Official websites for {exam.shortName}: <span className="text-fg">{exam.domains?.join(", ")}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btnSecondary} onClick={copy} data-cycle-ai-copy="">
              {copied === "yes" ? "Copied" : "Copy prompt"}
            </button>
            <span role="status" className="text-[13px] text-fg-secondary">
              {copied === "yes" ? "Prompt copied." : copied === "no" ? "Copying did not work. Open the prompt below and copy it." : ""}
            </span>
          </div>
          <details onToggle={(e) => (e.currentTarget.open && !prompt ? makePrompt() : undefined)}>
            <summary className="cursor-pointer text-[13px] font-semibold text-fg">Show the prompt</summary>
            {prompt && (
              <pre tabIndex={0} className="focus-ring mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-control border border-line bg-surface p-2 font-mono text-[12px]" data-cycle-ai-prompt="">
                {prompt}
              </pre>
            )}
          </details>
          <label className="text-[13px] font-semibold text-fg">
            The AI&apos;s answer
            <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={6} spellCheck={false} className={cn(field, "mt-1 w-full font-mono text-[12px]")} data-cycle-ai-paste="" />
          </label>
          <div>
            <button type="button" className={btnSecondary} onClick={fill} disabled={!paste.trim()} data-cycle-ai-fill="">
              Fill the form
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 rounded-card border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-800" data-cycle-ai-error="">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="mt-2 text-[13px] text-fg-secondary" data-cycle-ai-done="">
          {done}
        </p>
      )}
    </section>
  );
}

/** under a field: where the AI value came from (plain text), its Tentative badge and date-order warnings */
export function AiFieldMark({ mark }: { mark: AiMark | undefined }) {
  if (!mark) return null;
  if (mark.kind === "not-official") {
    return (
      <span className="mt-1 block text-[12px] font-normal text-danger-800" data-ai-mark="not-official">
        Not from an official source (not filled)
      </span>
    );
  }
  return (
    <span className="mt-1 block text-[12px] font-normal text-fg-secondary" data-ai-mark="filled">
      <span className="font-semibold text-primary-700">AI</span> · {mark.quote ? `“${mark.quote}”` : mark.link ? "the answer’s main official notice" : "no quote given"}
      {mark.url && (
        <>
          {" "}
          <a href={mark.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-link underline-offset-2 hover:underline" data-ai-mark-link="">
            source ↗<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </>
      )}
      {mark.tentative && (
        <span className={cn(pillDraft, "ml-1")} data-ai-mark-tentative="">
          Tentative
        </span>
      )}
      {mark.flags.map((f) => (
        <span key={f} className="mt-0.5 block font-semibold text-warning-800" data-ai-mark-flag="">
          Check the date order: {f}
        </span>
      ))}
    </span>
  );
}

/** the AI's notes, above the Save button (plain text) */
export function AiNotes({ notes }: { notes: string | null }) {
  if (!notes) return null;
  return (
    <div className="rounded-card border border-warning-200 bg-warning-50 px-3 py-2 text-[13px] text-warning-800" data-cycle-ai-notes="">
      <p className="font-semibold">Notes from the AI answer</p>
      <p className="mt-1 whitespace-pre-wrap">{notes}</p>
    </div>
  );
}
