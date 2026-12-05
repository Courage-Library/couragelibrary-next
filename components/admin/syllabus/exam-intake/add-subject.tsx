"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { extractJson } from "@/lib/prompts/paste-extract";
import {
  OUTLINE_MAX_LINES,
  SUBJECT_PASTE_MAX_ITEMS,
  SUBJECT_PASTE_MAX_OUTLINE_LINES,
  checkSubjectPaste,
  isHindiLanguageSubject,
  type SubjectPasteError,
} from "@/lib/syllabus/exam-intake-contract";
import type { AddScreen } from "@/services/syllabus/exam-intake.service";
import { createSubjectPasteAction } from "@/app/(site)/admin/syllabus/exams/actions";
import { btn, btnPrimary, card, crumbLink } from "./ui";

/**
 * EXAM-INTAKE-1 E2 screen 3 (mockup v4.1): one subject of one exam. The exam and subject are already chosen (from the
 * existing pattern); the prompt is ready to copy; the meter and the checks run live (the server checks again).
 */
export function AddSubjectView({ screen, prompt, loadError }: { screen: AddScreen | null; prompt: string; loadError: string | null }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<SubjectPasteError[]>([]);

  const live = useMemo(() => {
    if (!screen || !text.trim()) return null;
    const x = extractJson(text);
    if (!x.ok) return { parseError: x.message, check: null };
    return { parseError: null, check: checkSubjectPaste(x.data, { examSlug: screen.exam.slug, subjectName: screen.subject.name, hindiSubject: isHindiLanguageSubject({ name: screen.subject.name, slug: screen.subject.slug }) }) };
  }, [text, screen]);

  if (!screen) {
    return (
      <div className="flex flex-col gap-4 font-sans text-fg">
        <nav aria-label="Breadcrumb" className="text-body-sm text-fg-secondary">
          <Link className={crumbLink} href="/admin/syllabus">
            Syllabus
          </Link>
        </nav>
        <p role="alert" className="text-body text-danger-700">{loadError ?? "Could not load the subject."}</p>
      </div>
    );
  }
  const examHref = `/admin/syllabus/exams/${screen.exam.id}?pattern=${screen.pattern.id}`;
  const blockedReason = screen.subject.needsHindi
    ? "Needs Hindi names first: some topics of this subject in the master tree have no Hindi name. Add them there, then paste."
    : screen.blockingDraft
      ? `An older draft (v${screen.blockingDraft.versionNumber}) of this cycle and tier must be archived first.`
      : null;
  const meter = live?.check?.meter ?? null;
  const errors = live?.check && !live.check.ok ? live.check.errors : [];
  const canCheck = Boolean(live?.check?.ok) && !blockedReason && !screen.openReviewId && !pending;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  const submit = () =>
    start(async () => {
      setServerError(null);
      setServerErrors([]);
      const r = await createSubjectPasteAction({ examId: screen.exam.id, patternId: screen.pattern.id, subjectId: screen.subject.id, json: text });
      if ("success" in r && r.success === true) {
        router.push(`/admin/syllabus/exams/${screen.exam.id}/review/${r.data.sessionId}`);
        return;
      }
      setServerError(actionErrorMessage(r));
      const list = (r as { errors?: SubjectPasteError[] }).errors;
      if (Array.isArray(list)) setServerErrors(list);
    });

  const short = screen.exam.title.replace(/\s+(Constable|Examination|Exam)$/i, "");
  return (
    <div className="flex flex-col gap-6 font-sans text-fg" data-add-subject="">
      <nav aria-label="Breadcrumb" className="text-body-sm text-fg-secondary">
        <Link className={crumbLink} href="/admin/syllabus">
          Syllabus
        </Link>
        {" › "}
        <Link className={crumbLink} href={examHref}>
          {screen.exam.title}
        </Link>
        {" › "}
        {screen.inDraft ? "Update a subject" : "Add a subject"}
      </nav>
      <header>
        <h1 className="text-[28px] font-bold leading-tight">
          {screen.subject.name} <span className="font-light text-fg-secondary">for {short}</span>
        </h1>
        <p className="mt-1 max-w-prose text-body-sm text-fg-secondary">
          Copy the prompt into an AI assistant, then paste its answer here.
          {screen.inDraft ? " This subject is already in the draft: adding the new answer replaces only this subject." : ""}
        </p>
      </header>

      <ol className="flex list-none flex-wrap gap-2 p-0" aria-label="Progress">
        {["Copy the prompt", "Paste and check", "Review"].map((s, i) => {
          const current = i === (text.trim() ? 1 : 0);
          return (
            <li key={s} aria-current={current ? "step" : undefined} className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-body-sm font-semibold ${current ? "bg-primary-50 text-primary-800" : "bg-ink-50 text-fg-secondary"}`}>
              <span className={`grid size-6 place-items-center rounded-full text-[12px] ${current ? "bg-primary-700 text-white" : "bg-ink-100"}`}>{i + 1}</span>
              {s}
            </li>
          );
        })}
      </ol>

      {screen.openReviewId && (
        <p role="status" className="rounded-card border border-warning-200 bg-warning-50 p-4 text-body-sm">
          A review of this subject is already open.{" "}
          <Link className="font-semibold text-link underline" href={`/admin/syllabus/exams/${screen.exam.id}/review/${screen.openReviewId}`}>
            Continue the review
          </Link>{" "}
          or discard it there before pasting again.
        </p>
      )}
      {blockedReason && (
        <p role="alert" className="rounded-card border border-warning-200 bg-warning-50 p-4 text-body-sm" data-add-blocked="">
          {blockedReason}
        </p>
      )}

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-primary-50 p-5">
        <div>
          <h2 className="text-[15px] font-semibold">
            Prompt for {screen.subject.name} · {short} {screen.pattern.cycleYear}
            {screen.pattern.tierName ? ` · ${screen.pattern.tierName}` : ""}
          </h2>
          <p className="text-body-sm text-fg-secondary">
            {screen.preferred.length
              ? `It lists the ${screen.preferred.length} topics already in the master tree, so the AI reuses their names.`
              : "This subject has no topics in the master tree yet."}
          </p>
        </div>
        <button type="button" className={btnPrimary} onClick={copy} disabled={Boolean(blockedReason)} data-add-copy="">
          {copied ? "Copied" : "Copy prompt"}
        </button>
      </section>

      <section className={`${card} flex flex-col gap-3`}>
        <label htmlFor="subject-json" className="text-[15px] font-semibold">
          Paste the AI&apos;s answer
        </label>
        <textarea
          id="subject-json"
          data-add-textarea=""
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={Boolean(blockedReason) || Boolean(screen.openReviewId)}
          spellCheck={false}
          className="focus-ring min-h-[180px] w-full resize-y rounded-control border border-line-control bg-surface p-3 font-mono text-[12.5px]"
          placeholder={`{ "contract_version": 4, "exam": "${screen.exam.slug}", "subject": "${screen.subject.name}", "topics": [ … ] }`}
        />
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-body-sm text-fg-secondary" aria-live="polite" data-add-meter="">
          <span>
            Items <b className={`tabular-nums ${meter && meter.items > SUBJECT_PASTE_MAX_ITEMS ? "text-danger-700" : "text-fg"}`}>{meter ? meter.items.toLocaleString("en-IN") : 0}</b> / {SUBJECT_PASTE_MAX_ITEMS.toLocaleString("en-IN")}
          </span>
          <span>
            Outline lines <b className={`tabular-nums ${meter && meter.outlineLines > SUBJECT_PASTE_MAX_OUTLINE_LINES ? "text-danger-700" : "text-fg"}`}>{meter ? meter.outlineLines.toLocaleString("en-IN") : 0}</b> / {SUBJECT_PASTE_MAX_OUTLINE_LINES.toLocaleString("en-IN")}
          </span>
          <span>
            Longest outline <b className={`tabular-nums ${meter && meter.longestOutline > OUTLINE_MAX_LINES ? "text-danger-700" : "text-fg"}`}>{meter ? meter.longestOutline : 0}</b> / {OUTLINE_MAX_LINES} lines
          </span>
          {meter && (
            <span>
              Topics <b className="tabular-nums text-fg">{meter.topics}</b> · Subtopics <b className="tabular-nums text-fg">{meter.subtopics}</b>
            </span>
          )}
        </div>
        {live?.parseError && (
          <p role="alert" className="text-body-sm text-danger-700">
            {live.parseError}
          </p>
        )}
        {[...errors, ...serverErrors].length > 0 && (
          <ul role="alert" className="flex list-disc flex-col gap-1 pl-5 text-body-sm text-danger-700" data-add-errors="">
            {[...errors, ...serverErrors].slice(0, 12).map((e, i) => (
              <li key={i}>{e.message}</li>
            ))}
            {[...errors, ...serverErrors].length > 12 && <li>…and {[...errors, ...serverErrors].length - 12} more.</li>}
          </ul>
        )}
        {serverError && !serverErrors.length && (
          <p role="alert" className="text-body-sm text-danger-700">
            {serverError}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btnPrimary} disabled={!canCheck} onClick={submit} data-add-check="">
            {pending ? "Checking…" : "Check against the master"}
          </button>
          <span className="text-body-sm text-fg-secondary">Items we already have link by themselves. Nothing changes in the master until you decide.</span>
          <Link className={btn} href={examHref}>
            Back to the exam
          </Link>
        </div>
      </section>

      <section className={card}>
        <h3 className="text-[15px] font-semibold">Rules the answer must follow</h3>
        <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-fg-secondary">
          <li>Only this subject. Up to {OUTLINE_MAX_LINES} lines per outline.</li>
          <li>Broad areas (Physics, Chemistry, Biology, history periods) are topics, not subtopics.</li>
          <li>Use the existing names exactly, including &quot;&amp;&quot;.</li>
        </ul>
      </section>
    </div>
  );
}
