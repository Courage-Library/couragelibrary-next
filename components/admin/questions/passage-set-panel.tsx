"use client";

import React, { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  qfApproveSetAction,
  qfGetPassageSetAction,
  qfPublishSetAction,
  qfRejectSetAction,
  qfRequestSetChangesAction,
  qfSaveSetAction,
  qfSubmitSetForReviewAction,
} from "@/actions/question-factory.actions";
import { QF_REVIEW_CHECKLIST_ITEMS, type QuestionAuthoringItem, type QuestionOptionKey, type QuestionPassageSetDetail, type QuestionVersionDetail } from "@/types/question-factory";
import { PASSAGE_KIND_LABEL, PASSAGE_MAX_CHARS, PASSAGE_MIN_CHARS, PASSAGE_SET_CHECK } from "@/lib/questions/passage-set";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { StudioField, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { STAGE_LABEL, SquareTag, stageTone } from "@/components/admin/questions/question-ui";
import { UnderlineText } from "@/components/questions/underline-text";
import { Dialog } from "@/components/ui/dialog";

/**
 * PASSAGE-GROUPS P1 (owner "go", 26 Dec 2026; approved mockup, rule 127, tab "P1 · Review a set") — the Review drawer of ONE
 * passage set: the passage once, then its questions in order (number, question text, the right answer; open one to see its
 * options and explanation). Approve, reject and publish move the WHOLE set (fn_transition_passage_set /
 * fn_publish_passage_set); Edit changes the passage and its questions together — a published set gets a new version of the
 * set (fn_save_passage_set). The checks: the passage check plus the six of one question (the database needs all seven).
 * Every action is the guarded server action with the same permission as for one question.
 * P1: students see nothing new; a published set stays in the bank until mocks and practice show passages (P2).
 */
type Res = { success?: boolean; ok?: boolean; error?: unknown; message?: unknown; data?: unknown };
export type GetSet = (passageVersionId: string) => Promise<Res>;
const readSet: GetSet = (id) => qfGetPassageSetAction(id) as Promise<Res>;

const dangerAction = "adm-btn-danger focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 text-body-sm font-semibold text-danger-700 hover:bg-danger-50 disabled:cursor-not-allowed disabled:opacity-50";
const SET_CHECKS = [PASSAGE_SET_CHECK, ...QF_REVIEW_CHECKLIST_ITEMS] as ReadonlyArray<{ id: string; label: string }>;
const nf = new Intl.NumberFormat("en-IN");

function messageOf(res: Res | null | undefined): string | null {
  if (res && res.success === true) return null;
  const m = res && (typeof res.message === "string" ? res.message : typeof res.error === "string" ? res.error : null);
  return m || "The action did not complete. Nothing was changed.";
}

export function PassageSetPanel({
  passageVersionId,
  isAdmin,
  getSet = readSet,
  onClose,
  onDecided,
}: {
  passageVersionId: string | null;
  isAdmin: boolean;
  getSet?: GetSet;
  onClose: () => void;
  /** a decision went through: the list updates the set's questions (to = new stage, null = gone from the list) */
  onDecided: (passageVersionId: string, to: string | null, say: string, nextPassageVersionId?: string) => void;
}) {
  const [set, setSet] = useState<QuestionPassageSetDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  const [dialog, setDialog] = useState<null | "reject" | "changes" | "publish" | "edit">(null);
  const [reason, setReason] = useState("");
  const [editNote, setEditNote] = useState("");
  const [isPending, startTransition] = useTransition();
  const openRef = useRef<string | null>(passageVersionId);
  openRef.current = passageVersionId;

  const load = useCallback(
    (id: string) => {
      getSet(id).then(
        (res) => {
          if (openRef.current !== id) return;
          const err = messageOf(res);
          if (err) setLoadError(err);
          else {
            setChecklist({});
            setSet((res as { data: QuestionPassageSetDetail }).data);
          }
        },
        () => openRef.current === id && setLoadError("The set could not be loaded. Close and try again."),
      );
    },
    [getSet],
  );

  useEffect(() => {
    setSet(null);
    setLoadError(null);
    setActionError(null);
    setChecklist({});
    setDialog(null);
    setReason("");
    setEditNote("");
    if (passageVersionId) load(passageVersionId);
  }, [passageVersionId, load]);

  const stage = set?.lifecycleStatus ?? null;
  const n = set?.questionCount ?? 0;
  const approvable = stage === "IN_REVIEW" || (stage === "DRAFT" && isAdmin);
  const allTicked = SET_CHECKS.every((c) => checklist[c.id] === true);
  const canApprove = approvable && allTicked && (set?.blocking.length ?? 0) === 0 && !isPending;

  /** one guarded action; on success the list is told and the set is read again (its stage and buttons stay current) */
  const run = (steps: Array<() => Promise<Res>>, to: string | null, say: string, after?: (last: Res) => string | undefined) => {
    if (!set) return;
    const id = set.passageVersionId;
    setActionError(null);
    startTransition(async () => {
      let last: Res = { success: true };
      for (const step of steps) {
        last = await step().catch((e: unknown) => ({ success: false, message: e instanceof Error ? e.message : "The request failed." }) as Res);
        const err = messageOf(last);
        if (err) {
          setActionError(err);
          load(id);
          return;
        }
      }
      const nextId = after?.(last);
      setDialog(null);
      setReason("");
      setEditNote("");
      onDecided(id, to, say, nextId);
      load(nextId ?? id);
    });
  };

  const approve = () => set && run([() => qfApproveSetAction(set.passageVersionId, checklist) as Promise<Res>], "APPROVED", `Set ${set.key} approved (${n} questions).`);
  const sendForReview = () => set && run([() => qfSubmitSetForReviewAction(set.passageVersionId) as Promise<Res>], "IN_REVIEW", `Set ${set.key} sent for review.`);
  const reject = () => set && run([() => qfRejectSetAction(set.passageVersionId, reason.trim()) as Promise<Res>], null, `Set ${set.key} rejected.`);
  const sendBack = () => set && run([() => qfRequestSetChangesAction(set.passageVersionId, reason.trim()) as Promise<Res>], "CHANGES_REQUESTED", `Set ${set.key} sent back for changes.`);
  const publish = () => set && run([() => qfPublishSetAction(set.passageVersionId) as Promise<Res>], null, `Set ${set.key} published (${n} questions).`);

  /** Edit: in review = send back with the note, save, send for review again (as for one question); a published set → a new set version */
  const saveEdit = (edit: { title: string | null; text: string; items: Array<QuestionAuthoringItem & { position: number }> }) => {
    if (!set) return;
    const id = set.passageVersionId;
    const steps: Array<() => Promise<Res>> = [];
    if (stage === "IN_REVIEW") steps.push(() => qfRequestSetChangesAction(id, editNote.trim()) as Promise<Res>);
    steps.push(() => qfSaveSetAction(id, edit) as Promise<Res>);
    if (stage === "IN_REVIEW" || stage === "CHANGES_REQUESTED") steps.push(() => qfSubmitSetForReviewAction(id) as Promise<Res>);
    const revision = stage === "PUBLISHED";
    run(steps, revision ? stage : stage === "DRAFT" ? "DRAFT" : "IN_REVIEW", revision ? `New version of set ${set.key} saved as a draft.` : `Set ${set.key} saved.`, (last) =>
      revision ? (last.data as { passageVersionId?: string } | undefined)?.passageVersionId : undefined,
    );
  };

  const kindLabel = set ? PASSAGE_KIND_LABEL[set.kind] : "";
  const language = set?.language === "hi" ? "Hindi" : "English";

  return (
    <StudioDrawer
      open={!!passageVersionId}
      onClose={onClose}
      title={set ? `Set ${set.key}` : "Review set"}
      subtitle={set ? `${kindLabel} · ${n} questions · ${language}` : undefined}
      wide
      footer={
        set && dialog !== "edit" ? (
          <div className="space-y-2" data-set-footer="">
            {actionError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{actionError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              {stage === "IN_REVIEW" && (
                <>
                  <button type="button" onClick={() => setDialog("reject")} className={dangerAction}>Reject set…</button>
                  <button type="button" onClick={() => setDialog("changes")} className={studioQuietAction}>Send back…</button>
                </>
              )}
              {(stage === "DRAFT" || stage === "IN_REVIEW" || stage === "CHANGES_REQUESTED" || (stage === "PUBLISHED" && set.isCurrent)) && (
                <button type="button" onClick={() => setDialog("edit")} className={studioQuietAction}>Edit</button>
              )}
              {stage === "DRAFT" && (
                <button type="button" onClick={sendForReview} disabled={isPending} className={isAdmin ? studioQuietAction : studioPrimaryAction}>Send for review</button>
              )}
              {approvable && (
                <button type="button" onClick={approve} disabled={!canApprove} className={studioPrimaryAction} data-set-approve="">
                  Approve set ({n})
                </button>
              )}
              {stage === "APPROVED" && (
                <button type="button" onClick={() => setDialog("publish")} disabled={isPending} className={studioPrimaryAction}>Publish set ({n})…</button>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {loadError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{loadError}</p>}
      {!set && !loadError && passageVersionId && <p className="text-body-sm text-fg-secondary">Loading…</p>}

      {set && dialog !== "edit" && (
        <div className="space-y-4" data-set-panel="">
          <div className="flex flex-wrap items-center gap-2">
            <SquareTag tone={stageTone(set.lifecycleStatus)}>{STAGE_LABEL[set.lifecycleStatus] ?? set.lifecycleStatus}</SquareTag>
            {set.versionNumber > 1 && <SquareTag tone="muted">Version {set.versionNumber}</SquareTag>}
            {set.pastPaper && <span className="text-caption text-fg-secondary" data-set-past-paper="">{set.pastPaper} (applies to all {n})</span>}
          </div>
          {set.title && <h3 className="text-body-sm font-semibold text-cl-charcoal">{set.title}</h3>}
          <section aria-label="Passage">
            <div className="max-h-[260px] overflow-auto whitespace-pre-wrap rounded-card border border-line bg-ink-50 p-3 text-body-sm leading-7 text-fg" tabIndex={0} data-set-passage="">
              {set.passageText}
            </div>
            <p className="mt-1 text-caption text-fg-secondary">{nf.format(set.passageText.length)} characters</p>
          </section>

          <ol className="space-y-2" data-set-questions="">
            {set.questions.map((q, i) => (
              <SetQuestion key={q.versionId} q={q} n={q.passageSet?.position ?? i + 1} />
            ))}
          </ol>

          {set.blocking.length > 0 && approvable && (
            <p className="text-body-sm font-semibold text-danger-700" data-set-blocking="">Approve is blocked: {set.blocking.join(" ")}</p>
          )}
          {set.reviewNotes && (
            <section>
              <h3 className="mb-1 text-body-sm font-semibold text-cl-charcoal">Reviewer notes</h3>
              <p className="text-body-sm text-fg">{set.reviewNotes}</p>
            </section>
          )}
          {approvable && (
            <fieldset className="space-y-1 rounded-card border border-line p-3" data-set-checklist="">
              <legend className="px-1 text-caption font-semibold text-fg">Before you approve the set, check each one (for all {n} questions)</legend>
              {SET_CHECKS.map((c) => (
                <label key={c.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-body-sm text-fg">
                  <input type="checkbox" checked={checklist[c.id] === true} onChange={(e) => setChecklist((prev) => ({ ...prev, [c.id]: e.target.checked }))} className="size-5 shrink-0" />
                  {c.label}
                </label>
              ))}
            </fieldset>
          )}
          <p className="text-caption text-fg-secondary" data-set-note="">
            Approve and publish happen for the whole set.{" "}
            {stage === "PUBLISHED" ? "Editing any question or the passage creates a new version of the set." : "Edit changes the passage and its questions together."}
          </p>
          {stage === "CHANGES_REQUESTED" && <p className="text-caption text-fg-secondary">Edit it to send it back to review.</p>}
          {stage === "APPROVED" && <p className="text-body-sm text-fg-secondary">Approved and waiting to be published.</p>}
        </div>
      )}

      {set && dialog === "edit" && (
        <div className="space-y-3">
          {stage === "IN_REVIEW" && (
            <StudioField label="What did you change? (required)" htmlFor="ps-edit-note">
              <input id="ps-edit-note" value={editNote} onChange={(e) => setEditNote(e.target.value)} className={studioControl} />
            </StudioField>
          )}
          {stage === "PUBLISHED" && <p className="text-body-sm text-fg">Saving makes a new version of the whole set as a draft. The published set stays as it is until the new version is published.</p>}
          {actionError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{actionError}</p>}
          <SetEditor set={set} onCancel={() => setDialog(null)} onSave={saveEdit} isPending={isPending} needsNote={stage === "IN_REVIEW" && !editNote.trim()} />
        </div>
      )}

      <Dialog open={dialog === "reject" || dialog === "changes"} onOpenChange={(o) => !o && setDialog((x) => (x === "reject" || x === "changes" ? null : x))} title={dialog === "changes" ? `Send set ${set?.key ?? ""} back for changes` : `Reject set ${set?.key ?? ""}`} className="max-w-lg">
        {(dialog === "reject" || dialog === "changes") && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (dialog === "reject") reject();
              else sendBack();
            }}
          >
            <p className="text-body-sm text-fg-secondary">{dialog === "reject" ? `All ${n} questions of the set are rejected with it.` : `All ${n} questions go back with the set.`}</p>
            <StudioField label="Reason (required)" htmlFor="ps-reason">
              <textarea id="ps-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required className={`${studioControl} py-2`} />
            </StudioField>
            {actionError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{actionError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} className={studioQuietAction}>Cancel</button>
              <button type="submit" disabled={!reason.trim() || isPending} className={dialog === "reject" ? dangerAction : studioPrimaryAction}>
                {dialog === "reject" ? "Reject set" : "Send back"}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog
        open={dialog === "publish"}
        onOpenChange={(o) => !o && setDialog((x) => (x === "publish" ? null : x))}
        title={`Publish set ${set?.key ?? ""}?`}
        description={`The passage and its ${n} questions are published together. Students see passage sets once mock tests and practice show passages; until then the set waits in the bank.`}
        className="max-w-lg"
      >
        {dialog === "publish" && (
          <div className="flex justify-end gap-2" data-set-publish-dialog="">
            <button type="button" onClick={() => setDialog(null)} className={studioQuietAction}>Cancel</button>
            <button type="button" onClick={publish} disabled={isPending} className={studioPrimaryAction}>Publish set</button>
          </div>
        )}
      </Dialog>
    </StudioDrawer>
  );
}

/** one question of the set: number, question text and the right answer; open it for the options and the explanation */
function SetQuestion({ q, n }: { q: QuestionVersionDetail; n: number }) {
  return (
    <li className="rounded-card border border-line" data-set-question="">
      <details>
        <summary className="focus-ring flex min-h-11 cursor-pointer items-start gap-2 rounded-card p-2.5">
          <span className="shrink-0 rounded-control bg-ink-100 px-2 py-0.5 text-caption font-semibold text-fg">{n}</span>
          <span className="min-w-0 flex-1 text-body-sm text-fg"><UnderlineText text={q.stemPreview} cut /></span>
          {q.correctKey ? <SquareTag tone="green">{q.correctKey}</SquareTag> : <SquareTag tone="red">No answer key</SquareTag>}
        </summary>
        <div className="space-y-2 border-t border-line p-3 text-body-sm">
          <p className="whitespace-pre-wrap text-fg"><UnderlineText text={q.stem} /></p>
          <ul className="space-y-1">
            {q.options.map((o) => (
              <li key={o.key} className={o.key === q.correctKey ? "font-semibold text-success-800" : "text-fg"}>
                {o.key}. <UnderlineText text={o.text} />
                {o.key === q.correctKey && " ✓"}
              </li>
            ))}
          </ul>
          <div>
            <span className="text-caption font-semibold text-cl-slate">Explanation{q.explanationIsAi ? " · AI-written, not checked yet" : ""}</span>
            <p className="whitespace-pre-wrap text-fg"><UnderlineText text={q.explanationMd || "–"} /></p>
          </div>
          <p className="text-caption text-fg-secondary">{q.topicName ?? "No topic"} · <span className="capitalize">{q.difficulty}</span></p>
        </div>
      </details>
    </li>
  );
}

type EditQ = { position: number; stem: string; difficulty: string; options: Array<{ key: string; text: string }>; correctKey: string; explanation: string };

/** the passage and every question of the set in one form; Save runs the checks again for each question with its passage */
function SetEditor({
  set,
  onCancel,
  onSave,
  isPending,
  needsNote,
}: {
  set: QuestionPassageSetDetail;
  onCancel: () => void;
  onSave: (edit: { title: string | null; text: string; items: Array<QuestionAuthoringItem & { position: number }> }) => void;
  isPending: boolean;
  needsNote: boolean;
}) {
  const [title, setTitle] = useState(set.title ?? "");
  const [text, setText] = useState(set.passageText);
  const [qs, setQs] = useState<EditQ[]>(() =>
    set.questions.map((q, i) => ({
      position: q.passageSet?.position ?? i + 1,
      stem: q.stem,
      difficulty: q.difficulty,
      options: q.options.map((o) => ({ key: o.key, text: o.text })),
      correctKey: q.correctKey ?? "",
      explanation: q.explanationMd || "",
    })),
  );
  const length = text.trim().length;
  const lengthOk = length >= PASSAGE_MIN_CHARS && length <= PASSAGE_MAX_CHARS;
  const change = (i: number, patch: Partial<EditQ>) => setQs((prev) => prev.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  const save = () => {
    const items = qs.map((e, i) => {
      const meta = (set.questions[i]?.authoringMetadata || {}) as Record<string, unknown>;
      const item: QuestionAuthoringItem & { position: number } = {
        position: e.position,
        clientRef: String(meta.clientRef || `set-${e.position}`),
        stem: e.stem,
        language: set.language === "hi" ? "hi" : "en",
        difficulty: (["easy", "medium", "hard"].includes(e.difficulty) ? e.difficulty : "medium") as QuestionAuthoringItem["difficulty"],
        options: e.options.map((o) => ({ key: o.key as QuestionOptionKey, text: o.text })),
        correctKey: e.correctKey as QuestionOptionKey,
        explanationMd: e.explanation,
        sourceType: (["ORIGINAL", "PYQ", "ADAPTED"].includes(String(meta.sourceType)) ? meta.sourceType : "ORIGINAL") as QuestionAuthoringItem["sourceType"],
      };
      if (meta.distractorRationale) item.distractorRationale = meta.distractorRationale as QuestionAuthoringItem["distractorRationale"];
      if (meta.cognitiveTrap) item.cognitiveTrap = String(meta.cognitiveTrap);
      if (meta.pyq) item.pyq = meta.pyq as QuestionAuthoringItem["pyq"];
      return item;
    });
    onSave({ title: title.trim() || null, text, items });
  };

  return (
    <div className="space-y-4" data-set-editor="">
      <p className="text-caption text-fg-secondary">Saving runs the checks again for every question, with its passage.</p>
      <StudioField label="Passage title (optional)" htmlFor="ps-title">
        <input id="ps-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={studioControl} />
      </StudioField>
      <StudioField label={`Passage text (${nf.format(PASSAGE_MIN_CHARS)} to ${nf.format(PASSAGE_MAX_CHARS)} characters)`} htmlFor="ps-text">
        <textarea id="ps-text" value={text} onChange={(e) => setText(e.target.value)} rows={8} className={`${studioControl} py-2`} />
      </StudioField>
      <p className={`text-caption ${lengthOk ? "text-fg-secondary" : "font-semibold text-danger-700"}`}>
        {nf.format(length)} characters{lengthOk ? "" : ` — a passage needs ${nf.format(PASSAGE_MIN_CHARS)} to ${nf.format(PASSAGE_MAX_CHARS)}.`}
      </p>
      {qs.map((e, i) => (
        <fieldset key={e.position} className="space-y-2 rounded-card border border-line p-3">
          <legend className="px-1 text-caption font-semibold text-fg">Question {e.position}</legend>
          <StudioField label="Question text" htmlFor={`ps-stem-${e.position}`}>
            <textarea id={`ps-stem-${e.position}`} value={e.stem} onChange={(ev) => change(i, { stem: ev.target.value })} rows={2} className={`${studioControl} py-2`} />
          </StudioField>
          <div className="space-y-2" role="group" aria-label={`Options of question ${e.position} — mark the correct one`}>
            {e.options.map((o, k) => (
              <div key={o.key} className="flex items-center gap-2">
                <input type="radio" name={`ps-correct-${e.position}`} checked={e.correctKey === o.key} onChange={() => change(i, { correctKey: o.key })} aria-label={`Option ${o.key} of question ${e.position} is correct`} className="size-5 shrink-0" />
                <span aria-hidden="true" className="w-4 text-caption font-bold text-fg-secondary">{o.key}</span>
                <input value={o.text} aria-label={`Option ${o.key} of question ${e.position}`} onChange={(ev) => change(i, { options: e.options.map((p, m) => (m === k ? { ...p, text: ev.target.value } : p)) })} className={studioControl} />
              </div>
            ))}
          </div>
          <StudioField label="Difficulty" htmlFor={`ps-diff-${e.position}`}>
            <select id={`ps-diff-${e.position}`} value={e.difficulty} onChange={(ev) => change(i, { difficulty: ev.target.value })} className={studioControl}>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </StudioField>
          <StudioField label="Explanation (at least 40 characters)" htmlFor={`ps-exp-${e.position}`}>
            <textarea id={`ps-exp-${e.position}`} value={e.explanation} onChange={(ev) => change(i, { explanation: ev.target.value })} rows={3} className={`${studioControl} py-2`} />
          </StudioField>
        </fieldset>
      ))}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={isPending || !lengthOk || needsNote} className={studioPrimaryAction}>{isPending ? "Saving…" : "Save set"}</button>
        <button type="button" onClick={onCancel} className={studioQuietAction}>Cancel</button>
      </div>
    </div>
  );
}
