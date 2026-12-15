"use client";

import { useState } from "react";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { generateStepExamPromptAction } from "@/app/(site)/admin/exams/actions";
import { btnPrimary, btnSecondary } from "@/components/admin/exam-onboarding/exams-ui";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { AI_PROMPT, type ExamTabKey } from "@/lib/admin/exam-page";
import { ErrorLine } from "./parts";

/**
 * ADMIN-UX-17: the tab's small "✦ AI prompt for …" button. The server builds the prompt (unchanged); the person copies
 * EXACTLY that text — its reference lines at the top are what the server checks when an answer comes back.
 */
export function AiPromptButton({ tab, examId, examName, cycleYear }: { tab: ExamTabKey; examId: string; examName: string; cycleYear?: number }) {
  const { step, subject } = AI_PROMPT[tab];
  const [promptText, setPromptText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  const load = async () => {
    setOpen(true);
    setCopied(null);
    setError(null);
    setPromptText(null);
    setBusy(true);
    const res = await generateStepExamPromptAction(step, { examId, examName, cycleYear }).catch(() => null);
    setBusy(false);
    if (res?.success && res.promptText) setPromptText(res.promptText);
    else setError(actionErrorMessage(res, "The prompt could not be made. Please try again."));
  };
  const copy = async () => {
    if (!promptText) return;
    try {
      await navigator.clipboard.writeText(promptText);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };

  return (
    <>
      <button type="button" className={cn(btnSecondary, "adm-btn-sm")} onClick={load} disabled={busy} data-ai-prompt={tab}>
        <span aria-hidden="true">✦</span> AI prompt for {subject}
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={`AI prompt for ${subject}`}
        description="Copy this into an AI chat to research the exam. Check the answer against official sources."
        footer={
          <>
            <button type="button" className={btnSecondary} onClick={() => setOpen(false)}>
              Close
            </button>
            <button type="button" className={btnPrimary} onClick={copy} disabled={!promptText} data-ai-copy="">
              {copied === "yes" ? "Copied" : "Copy prompt"}
            </button>
          </>
        }
      >
        {busy && <p className="text-body-sm text-cl-slate">Making the prompt…</p>}
        {error && <ErrorLine>{error}</ErrorLine>}
        {promptText && (
          <pre tabIndex={0} aria-label="Prompt text" className="focus-ring max-h-72 overflow-auto whitespace-pre-wrap rounded-control border border-cl-line bg-cl-cloud p-3 font-mono text-caption text-cl-charcoal" data-ai-text="">
            {promptText}
          </pre>
        )}
        <p role="status" className="mt-2 text-body-sm text-cl-slate">
          {copied === "yes" ? "Prompt copied." : copied === "no" ? "Copying did not work. Select the text and copy it." : ""}
        </p>
      </Dialog>
    </>
  );
}
