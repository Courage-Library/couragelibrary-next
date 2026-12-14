"use client";

import React, { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { PillRouteTabs, PillTabs } from "@/components/admin/pill-tabs";
import { StudioPageHeader, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { LessonBlocksRenderer, PlainMath } from "@/components/learning/lesson-blocks-renderer";
import { validateLesson, type BlockError, type LessonBlock, type LessonMeta } from "@/lib/lessons/blocks";
import { readingMinutes } from "@/lib/lessons/reading-time";
import { formatIst } from "@/lib/learning/coverage-view";
import { MAIN_BUTTON, canonicalJson, describeProblem, editorStep, jsonErrorLine, lessonWarnings, type EditorStep, type LessonWarning, type Problem } from "@/lib/lessons/lesson-check-view";
import type { LessonEditorContext, LessonEditorData } from "@/lib/lessons/admin-types";
import { publishLessonAction, saveLessonDraftAction } from "@/app/(site)/admin/lessons/actions";

/**
 * CA-3 lesson editor; ADMIN-UX-9 (approved design, decision 145). The lesson as JSON { meta, blocks } (LessonBlocksSpec v2) beside
 * the student preview, each scrolling on its own. ONE main button follows the step bar
 * (Published vN → Editing → Checked → Published vN+1): Check → Save draft → "Publish vN+1…" (one confirm);
 * "Discard changes" (with a confirm) only throws away unsaved edits. The rules are unchanged: Check = the same validator
 * as the database; Save checks first; only the SAVED draft can be published (the server runs the completeness checklist).
 * Two warnings are advice only and never block anything. The path stays in the top bar ("Content / Lessons").
 */

const STARTER = {
  meta: { title: "Lesson title", estimated_minutes: 10 },
  blocks: [
    { id: "intro", type: "heading", level: 2, text: "Introduction" },
    { id: "p1", type: "paragraph", text: "Write the explanation here. **Bold**, *italic*, `code` and $x^2$ are allowed." },
  ],
};

const NO_LINKS = { nodes: {}, images: {} };

type Checked = { json: string; ok: boolean; problems: Problem[]; warnings: LessonWarning[] };
type Lesson = { meta: LessonMeta; blocks: LessonBlock[] };

export function LessonEditor({ data, context, loadError }: { data: LessonEditorData | null; context: LessonEditorContext | null; loadError: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const saved: Lesson | null = useMemo(() => (data?.meta && data?.blocks ? { meta: data.meta, blocks: data.blocks } : null), [data]);
  const initial = useMemo(() => JSON.stringify(saved ?? STARTER, null, 2), [saved]);
  const savedWarnings = useMemo(() => (saved ? lessonWarnings(saved.meta, saved.blocks, initial) : []), [saved, initial]);
  const [json, setJson] = useState(initial);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [preview, setPreview] = useState<Lesson | null>(saved); // the last version that passed Check (or the saved one)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<null | "publish" | "discard">(null);
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const [phoneWidth, setPhoneWidth] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  if (!data) {
    return (
      <div className="space-y-5">
        <StudioPageHeader title="Lesson" />
        <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-4 py-3 text-[13px] font-semibold text-danger-800">
          {loadError || "Could not load the lesson."}
        </p>
      </div>
    );
  }

  const id = data.document.id;
  const hi = data.language === "hi";
  const base = `/admin/lessons/${id}`;
  const langTabs = [
    { href: base, label: "English" },
    { href: `${base}?lang=hi`, label: "Hindi" },
  ];

  const dirty = canonicalJson(json) !== canonicalJson(initial);
  const current = checked && checked.json === json ? checked : null;
  const checkedOk = Boolean(current?.ok);
  const step: EditorStep = editorStep({ dirty, checkedOk, source: data.source, hasVersion: Boolean(data.versionId) });
  const main = MAIN_BUTTON[step];
  const published = context?.publishedVersionNumber ?? (hi ? null : data.document.currentVersion);
  const next = data.source === "DRAFT" && data.versionNumber ? data.versionNumber : (context?.nextVersionNumber ?? null);
  const nextLabel = next ? `v${next}` : "the new version";

  /** The same validator as the database (unchanged); fills the plain-word results and the two warnings. */
  const check = (): Lesson | null => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch (err) {
      const line = jsonErrorLine(json, err instanceof Error ? err.message : "");
      setChecked({ json, ok: false, problems: [{ ...describeProblem({ path: "$", code: "JSON", message: "" }, json, null), line }], warnings: [] });
      return null; // the preview keeps the last good version (marked "Changed since the last check")
    }
    const o = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { meta?: unknown; blocks?: unknown }) : {};
    const v = validateLesson(o.meta, o.blocks);
    if (!v.ok) {
      setChecked({ json, ok: false, problems: v.errors.slice(0, 40).map((e) => describeProblem(e, json, o.blocks)), warnings: [] });
      return null; // the preview keeps the last good version (marked "Changed since the last check")
    }
    setChecked({ json, ok: true, problems: [], warnings: lessonWarnings(v.meta, v.blocks, json) });
    setPreview({ meta: v.meta, blocks: v.blocks });
    return { meta: v.meta, blocks: v.blocks };
  };

  const save = () => {
    if (!check()) return;
    start(async () => {
      const r = await saveLessonDraftAction(id, data.language, json);
      if (r.success) {
        setMessage({ kind: "ok", text: `Draft saved (v${r.data.versionNumber}). Publish it when you are ready.` });
        router.refresh();
      } else {
        setMessage({ kind: "error", text: r.error });
        if ("errors" in r && r.errors) setChecked({ json, ok: false, problems: (r.errors as BlockError[]).map((e) => describeProblem(e, json, blocksOf(json))), warnings: [] });
      }
    });
  };

  const publish = () =>
    start(async () => {
      if (!data.versionId) return;
      const r = await publishLessonAction(id, data.versionId);
      setConfirm(null);
      if (r.success) {
        setMessage({ kind: "ok", text: `Published. Students now see ${nextLabel}.` });
        router.refresh();
      } else setMessage({ kind: "error", text: r.error });
    });

  /** UI only (owner, ADMIN-UX-9 answer 2): the unsaved edits go; nothing in the database changes. */
  const discard = () => {
    setJson(initial);
    setChecked(null);
    setPreview(saved);
    setConfirm(null);
    setMessage({ kind: "ok", text: "Changes discarded. The editor shows the last saved version." });
  };

  const goToLine = (line: number) => {
    const el = textRef.current;
    if (!el) return;
    setPane("edit");
    const lines = el.value.split("\n");
    const startAt = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(startAt, startAt + (lines[line - 1]?.length ?? 0));
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
    el.scrollTop = Math.max(0, (line - 4) * lh);
  };

  const shown = dirty ? preview : (preview ?? saved);
  const minutes = shown ? readingMinutes(shown.blocks) : null;
  const metaLine = [context?.topicPath, context ? (context.usedBy.length ? `Used by ${context.usedBy.join(", ")}` : "Not in an exam course yet") : null, minutes ? `${minutes} min read` : null]
    .filter(Boolean)
    .join(" · ");

  const mainButton =
    main === "check" ? (
      <button type="button" className={studioPrimaryAction} disabled={pending} onClick={() => check()} data-main="check">
        Check
      </button>
    ) : main === "save" ? (
      <button type="button" className={studioPrimaryAction} disabled={pending} onClick={save} data-main="save">
        {pending ? "Saving…" : "Save draft"}
      </button>
    ) : (
      <button type="button" className={studioPrimaryAction} disabled={pending} onClick={() => setConfirm("publish")} data-main="publish">
        Publish {nextLabel}…
      </button>
    );

  const noTranslation = hi && data.source === "NONE";

  return (
    <div className="flex flex-col gap-4" data-lesson-editor="" data-step={noTranslation ? "none" : step}>
      <StudioPageHeader
        title={data.document.title}
        description={metaLine || undefined}
        primary={noTranslation || confirm ? undefined : mainButton}
        actions={
          <>
            {dirty && !noTranslation && (
              <button type="button" className={studioQuietAction} disabled={pending} onClick={() => setConfirm("discard")} data-discard="">
                Discard changes
              </button>
            )}
            {hi && !noTranslation && (
              <Link href={`/admin/lessons/${id}/translate`} className={studioQuietAction}>
                Translation screen
              </Link>
            )}
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillRouteTabs label="Lesson language" tabs={langTabs} current={hi ? langTabs[1].href : langTabs[0].href} data-lesson-language="" />
        {!noTranslation && <StepBar step={step} published={published} nextLabel={nextLabel} />}
      </div>

      <div role="status" aria-live="polite">
        {message && (
          <p className={cn("rounded-card border px-4 py-3 text-[13px] font-semibold", message.kind === "ok" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800")} data-message={message.kind}>
            {message.text}
          </p>
        )}
      </div>

      {confirm === "publish" && (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-primary-200 bg-primary-50 px-4 py-3 text-[14px] text-fg" data-confirm="publish">
          <span className="font-semibold">{published ? `Students will see ${nextLabel} instead of v${published}.` : `Students will see ${nextLabel}.`}</span>
          <span className="ml-auto flex gap-2">
            <button type="button" className={studioQuietAction} onClick={() => setConfirm(null)} disabled={pending}>
              Cancel
            </button>
            <button type="button" className={studioPrimaryAction} onClick={publish} disabled={pending} data-confirm-publish="">
              {pending ? "Publishing…" : `Publish ${nextLabel}`}
            </button>
          </span>
        </div>
      )}
      {confirm === "discard" && (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 text-[14px] text-fg" data-confirm="discard">
          <span className="font-semibold">Discard your unsaved changes? The editor goes back to the last saved version.</span>
          <span className="ml-auto flex gap-2">
            <button type="button" className={studioQuietAction} onClick={() => setConfirm(null)}>
              Keep editing
            </button>
            <button type="button" className={studioPrimaryAction} onClick={discard} data-confirm-discard="">
              Discard changes
            </button>
          </span>
        </div>
      )}

      {noTranslation ? (
        <section className="flex flex-col items-start gap-2 rounded-card border border-line bg-surface p-[18px]" data-no-translation="">
          <h2 className="text-[17px] font-bold text-fg">No translation yet</h2>
          <p className="max-w-2xl text-[14px] text-fg-secondary">
            The translation starts from the published English lesson: copy the prompt, paste the answer, check it, then publish it here.
          </p>
          <Link href={`/admin/lessons/${id}/translate`} className={studioQuietAction} data-translate-link="">
            Open the translation screen →
          </Link>
        </section>
      ) : (
        <>
          <CheckResults checked={current} canSave={step === "checked"} savedWarnings={!dirty && !current ? savedWarnings : []} onLine={goToLine} />

          <div className="lg:hidden">
            <PillTabs
              label="Editor or preview"
              idPrefix="lesson-pane"
              tabs={[
                { key: "edit", label: "Edit" },
                { key: "preview", label: "Preview" },
              ]}
              selected={pane}
              onSelect={(k) => setPane(k === "preview" ? "preview" : "edit")}
              data-lesson-panes=""
            />
          </div>

          <div className="grid gap-4 lg:h-[max(32rem,calc(100dvh-19rem))] lg:grid-cols-2" data-lesson-workspace="">
            <section
              aria-label="Lesson JSON"
              className={cn("h-[70dvh] min-h-0 flex-col rounded-card border border-line bg-surface p-3 lg:flex lg:h-full", pane === "edit" ? "flex" : "hidden")}
              data-pane="edit"
            >
              <label htmlFor="lesson-json" className="mb-1 block text-[13px] font-semibold text-fg">
                Lesson JSON (meta + blocks)
              </label>
              <textarea
                id="lesson-json"
                ref={textRef}
                value={json}
                onChange={(e) => setJson(e.target.value)}
                spellCheck={false}
                className={cn(studioControl, "min-h-0 flex-1 resize-none overflow-auto py-2 font-mono text-[12px] leading-[18px]")}
              />
            </section>
            <section
              aria-labelledby="preview-title"
              className={cn("h-[70dvh] min-h-0 flex-col rounded-card border border-line bg-surface lg:flex lg:h-full", pane === "preview" ? "flex" : "hidden")}
              data-pane="preview"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                <h2 id="preview-title" className="text-[15px] font-bold text-fg">
                  Student preview
                </h2>
                <button type="button" aria-pressed={phoneWidth} onClick={() => setPhoneWidth((x) => !x)} className={studioQuietAction} data-phone-width="">
                  Phone width
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4" data-preview-scroll="">
                <div className={cn(phoneWidth && "mx-auto max-w-[390px] rounded-card border border-line p-3")} data-preview-frame={phoneWidth ? "phone" : "full"}>
                  {shown ? (
                    <>
                      {dirty && !checkedOk && <p className="mb-3 text-caption text-fg-secondary">Changed since the last check. Press Check to update the preview.</p>}
                      <p className="mb-3 text-h2 font-bold text-fg">{shown.meta.title}</p>
                      <LessonBlocksRenderer blocks={shown.blocks} links={NO_LINKS} Math={PlainMath} preview />
                      <p className="mt-4 text-caption text-fg-secondary">Formulas show their reading here; students see them typeset.</p>
                    </>
                  ) : (
                    <p className="text-[13px] text-fg-secondary">Press Check to see the lesson as students will.</p>
                  )}
                </div>
              </div>
            </section>
          </div>
        </>
      )}

      {context && (
        <details className="rounded-card border border-line bg-surface px-4 py-3 text-[13px]" data-history="">
          <summary className="focus-ring min-h-10 cursor-pointer rounded-control py-2 font-semibold text-fg">History</summary>
          <p className="mt-2 text-fg-secondary">
            Address: <span className="font-mono text-fg">{context.slug}</span>
          </p>
          {context.history.length === 0 ? (
            <p className="mt-2 text-fg-secondary">No versions yet.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1">
              {context.history.map((v) => (
                <li key={v.versionNumber} className="flex flex-wrap gap-2">
                  <span className="font-semibold tabular-nums text-fg">v{v.versionNumber}</span>
                  <span className="text-fg-secondary">{v.state === "LIVE" ? "Published (students see this)" : v.state === "EARLIER" ? "Published earlier" : "Draft"}</span>
                  {v.at && <span className="text-fg-secondary">· {formatIst(v.at)}</span>}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}

function blocksOf(json: string): unknown {
  try {
    return (JSON.parse(json) as { blocks?: unknown }).blocks;
  } catch {
    return null;
  }
}

const STEP_INDEX: Record<EditorStep, number> = { start: 0, editing: 1, checked: 2, ready: 3 };

function StepBar({ step, published, nextLabel }: { step: EditorStep; published: number | null; nextLabel: string }) {
  const labels = [published ? `Published v${published}` : "Not published", "Editing", "Checked", `Published ${nextLabel}`];
  const at = STEP_INDEX[step];
  return (
    <ol aria-label="Publishing steps" className="flex flex-wrap items-center gap-1 text-[13px]" data-steps="">
      {labels.map((l, i) => {
        const state = i < at ? "done" : i === at ? "current" : "todo";
        return (
          <li key={i} className="flex items-center gap-1" data-step-state={state}>
            {i > 0 && (
              <span aria-hidden="true" className="text-fg-secondary">
                →
              </span>
            )}
            <span
              aria-current={state === "current" ? "step" : undefined}
              className={cn(
                "inline-flex min-h-8 items-center rounded-full border px-2.5 font-semibold",
                state === "current" ? "border-primary-700 bg-primary-50 text-primary-800" : state === "done" ? "border-success-200 bg-success-50 text-success-800" : "border-line text-fg-secondary",
              )}
            >
              {state === "done" && <span className="sr-only">Done: </span>}
              {l}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function CheckResults({ checked, canSave, savedWarnings, onLine }: { checked: Checked | null; canSave: boolean; savedWarnings: LessonWarning[]; onLine: (line: number) => void }) {
  if (checked && !checked.ok) {
    return (
      <section aria-label="Check results" className="rounded-card border border-danger-200 bg-danger-50 px-4 py-3 text-[13px] text-danger-800" data-check="failed">
        <p className="font-semibold">{checked.problems.length === 1 ? "1 problem to fix before saving:" : `${checked.problems.length} problems to fix before saving:`}</p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {checked.problems.map((p, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-2" data-problem="">
              <span className="font-semibold">{p.where}:</span>
              <span>{p.message}</span>
              {p.line !== null && <LineButton line={p.line} onLine={onLine} />}
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const warnings = checked ? checked.warnings : savedWarnings;
  if (!checked && warnings.length === 0) return null;
  return (
    <section aria-label="Check results" className="flex flex-col gap-2" data-check={checked ? "passed" : "saved"}>
      {checked && (
        <p className="rounded-card border border-success-200 bg-success-50 px-4 py-3 text-[13px] font-semibold text-success-800">
          {canSave ? "The lesson passed the check. Save it as a draft next." : "The lesson passed the check."}
        </p>
      )}
      {warnings.length > 0 && (
        <div className="rounded-card border border-line bg-surface px-4 py-3 text-[13px] text-fg" data-warnings="">
          <p className="font-semibold">Worth a look (this does not stop saving or publishing):</p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {warnings.map((w, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-2" data-warning={w.code}>
                <span className="font-semibold">{w.where}:</span>
                <span>{w.message}</span>
                {w.line !== null && <LineButton line={w.line} onLine={onLine} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function LineButton({ line, onLine }: { line: number; onLine: (line: number) => void }) {
  return (
    <button type="button" onClick={() => onLine(line)} className="focus-ring inline-flex min-h-8 items-center rounded-control px-1.5 font-semibold text-link underline" data-line={line}>
      Go to line {line}
    </button>
  );
}
