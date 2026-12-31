"use client";

import React, { useEffect, useState } from "react";
import type { AdminCurrentAffairsFullArticle } from "@/types/current-affairs";
import { StudioField, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { SquareTag } from "@/components/admin/questions/question-ui";
import { UnderlineText } from "@/components/questions/underline-text";
import { MCQ_LIMITS, parseMcqDraft, type McqDraft, type McqKey } from "@/lib/current-affairs/ca-mcq";

/**
 * CA-8.4 — the story's Daily 10Q question, inside the review drawer (owner decisions 31 Dec 2026: M1, D1, D2, D4).
 * While the story is a draft / in review and was never published (and is Critical or High): "Draft with AI" (only when
 * the owner switch is on) or "Write it yourself" → the reviewer checks and edits every field → "Save as draft question"
 * puts ONE draft into the question bank and links it. A human approves it later in Questions › Review; nothing here
 * approves or publishes. The AI text is untrusted: shown only as text nodes and form values, checked again on save.
 */
type Res = { success?: boolean; data?: unknown; error?: { code?: string; message?: string } | string };
type Ctx = {
  block: string | null;
  blockText: string | null;
  aiOn: boolean;
  exams: Array<{ id: string; title: string }>;
  topics: Array<{ id: string; name: string; primary: boolean }>;
  defaultExamId: string | null;
  defaultTopicId: string | null;
};
export type McqCall = (url: string, method: "GET" | "POST", body?: unknown) => Promise<Res>;

const realCall: McqCall = (url, method, body) =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined })
    .then((r) => r.json().catch(() => ({ success: false, error: { message: `The server answered ${r.status}.` } })))
    .catch(() => ({ success: false, error: { message: "No answer came back from the server. Nothing was saved." } }));

const msg = (r: Res | null | undefined) => {
  if (r && r.success === true) return null;
  const e = r?.error;
  return typeof e === "string" ? e : e?.message || "The action did not complete. Nothing was saved.";
};

const KEYS: McqKey[] = ["A", "B", "C", "D"];
const empty = (): McqDraft => ({ stem: "", options: KEYS.map((key) => ({ key, text: "" })), correctKey: "A", explanationMd: "", difficulty: "medium" });

export function CaMcqPanel({ article, call = realCall, onLinked }: { article: AdminCurrentAffairsFullArticle; call?: McqCall; onLinked: () => void }) {
  const base = `/api/admin/current-affairs/articles/${encodeURIComponent(article.id)}/mcq`;
  const linked = article.questionMappings || [];
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const [draft, setDraft] = useState<McqDraft | null>(null);
  const [aiDrafted, setAiDrafted] = useState(false);
  const [examId, setExamId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [busy, setBusy] = useState<null | "ai" | "save">(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    setCtx(null);
    setCtxError(null);
    setDraft(null);
    setError(null);
    setSaved(null);
    if (linked.length > 0) return;
    let live = true;
    call(base, "GET").then((r) => {
      if (!live) return;
      const e = msg(r);
      if (e || !r.data) setCtxError(e || "The question panel could not be loaded.");
      else {
        const c = r.data as Ctx;
        setCtx(c);
        setExamId(c.defaultExamId ?? "");
        setTopicId(c.defaultTopicId ?? "");
      }
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.id, linked.length]);

  const askAi = async () => {
    setBusy("ai");
    setError(null);
    const r = await call(`${base}/draft`, "POST", {});
    setBusy(null);
    const e = msg(r);
    if (e) return setError(e);
    // the browser checks the reply too (the server already did, and checks again on save)
    const p = parseMcqDraft((r.data as { draft?: unknown } | undefined)?.draft);
    if (!p.ok) return setError(`The AI answer was refused: ${p.errors.join(" ")}`);
    setDraft(p.draft);
    setAiDrafted(true);
  };

  const save = async () => {
    if (!draft) return;
    const p = parseMcqDraft({ ...draft, explanation: draft.explanationMd });
    if (!p.ok) return setError(p.errors.join(" "));
    setBusy("save");
    setError(null);
    const r = await call(base, "POST", { draft: { ...p.draft, explanation: p.draft.explanationMd }, examId, topicId, aiDrafted });
    setBusy(null);
    const e = msg(r);
    if (e) return setError(e);
    setSaved("Saved as a draft question. Approve it in Questions › Review.");
    setDraft(null);
    onLinked();
  };

  const setOpt = (k: McqKey, text: string) => setDraft((d) => (d ? { ...d, options: d.options.map((o) => (o.key === k ? { ...o, text } : o)) } : d));

  return (
    <section aria-labelledby="ca-mcq-title" className="space-y-3 rounded-card border border-line p-4" data-ca-mcq="">
      <h3 id="ca-mcq-title" className="text-body-sm font-semibold text-fg-secondary">Daily 10Q question</h3>

      {linked.length > 0 &&
        linked.map((q) => (
          <div key={q.questionId} className="space-y-1" data-ca-mcq-linked="">
            <p className="text-body-sm text-fg">{q.questionText ? <UnderlineText text={q.questionText} /> : "Question text not available."}</p>
            <p className="flex flex-wrap items-center gap-1.5 text-caption text-fg-secondary">
              <SquareTag tone="muted">{q.questionStatus === "published" ? "Approved and published" : "Waiting for approval"}</SquareTag>
              {q.questionStatus !== "published" && (
                <a href="/admin/questions/review" className="focus-ring rounded-badge font-medium text-link underline-offset-2 hover:underline">
                  Open Questions › Review
                </a>
              )}
            </p>
          </div>
        ))}

      {saved && <p role="status" className="text-body-sm font-semibold text-success-800">{saved}</p>}
      {ctxError && <p role="alert" className="text-body-sm font-semibold text-danger-700">{ctxError}</p>}
      {linked.length === 0 && ctx?.blockText && <p className="text-body-sm text-fg-secondary" data-ca-mcq-block={ctx.block ?? ""}>{ctx.blockText}</p>}

      {linked.length === 0 && ctx && !ctx.block && !draft && (
        <div className="flex flex-wrap gap-2">
          {ctx.aiOn && (
            <button type="button" onClick={askAi} disabled={busy !== null} aria-busy={busy === "ai"} className={studioPrimaryAction} data-ca-mcq-ai="">
              {busy === "ai" ? "Drafting…" : "Draft with AI"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setDraft(empty());
              setAiDrafted(false);
            }}
            disabled={busy !== null}
            className={studioQuietAction}
            data-ca-mcq-write=""
          >
            Write it yourself
          </button>
        </div>
      )}

      {draft && ctx && (
        <div className="space-y-3" data-ca-mcq-form="">
          {aiDrafted && <p className="rounded-control bg-warning-50 px-3 py-2 text-body-sm text-warning-800">AI draft — check every fact against the story before you save.</p>}
          <StudioField label={`Question (${MCQ_LIMITS.stemMin}–${MCQ_LIMITS.stemMax} characters)`} htmlFor="ca-mcq-stem">
            <textarea id="ca-mcq-stem" value={draft.stem} onChange={(e) => setDraft({ ...draft, stem: e.target.value })} rows={3} maxLength={MCQ_LIMITS.stemMax} className={`${studioControl} py-2`} />
          </StudioField>
          <fieldset className="space-y-2">
            <legend className="text-caption font-medium text-cl-slate">Options (tick the right answer)</legend>
            {draft.options.map((o) => (
              <div key={o.key} className="flex items-center gap-2">
                <input type="radio" name="ca-mcq-key" checked={draft.correctKey === o.key} onChange={() => setDraft({ ...draft, correctKey: o.key })} aria-label={`Option ${o.key} is the right answer`} className="size-5 shrink-0" />
                <span className="text-body-sm font-semibold text-fg">{o.key}</span>
                <input value={o.text} onChange={(e) => setOpt(o.key, e.target.value)} maxLength={MCQ_LIMITS.optionMax} aria-label={`Option ${o.key}`} className={studioControl} />
              </div>
            ))}
          </fieldset>
          <StudioField label={`Explanation (at least ${MCQ_LIMITS.explanationMin} characters)`} htmlFor="ca-mcq-exp">
            <textarea id="ca-mcq-exp" value={draft.explanationMd} onChange={(e) => setDraft({ ...draft, explanationMd: e.target.value })} rows={3} maxLength={MCQ_LIMITS.explanationMax} className={`${studioControl} py-2`} />
          </StudioField>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StudioField label="Exam" htmlFor="ca-mcq-exam">
              <select id="ca-mcq-exam" value={examId} onChange={(e) => setExamId(e.target.value)} className={studioControl}>
                {ctx.exams.map((x) => (
                  <option key={x.id} value={x.id}>{x.title}</option>
                ))}
              </select>
            </StudioField>
            <StudioField label="Topic" htmlFor="ca-mcq-topic">
              <select id="ca-mcq-topic" value={topicId} onChange={(e) => setTopicId(e.target.value)} className={studioControl}>
                {ctx.topics.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}{x.primary ? " (primary)" : ""}</option>
                ))}
              </select>
            </StudioField>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={save} disabled={busy !== null || !examId || !topicId} aria-busy={busy === "save"} className={studioPrimaryAction} data-ca-mcq-save="">
              {busy === "save" ? "Saving…" : "Save as draft question"}
            </button>
            <button type="button" onClick={() => setDraft(null)} disabled={busy !== null} className={studioQuietAction}>
              Cancel
            </button>
          </div>
          <p className="text-caption text-fg-secondary">Saved questions are time-sensitive: they leave mocks and the Daily 10Q once stale. A reviewer approves them in Questions › Review.</p>
        </div>
      )}
      {error && <p role="alert" className="text-body-sm font-semibold text-danger-700" data-ca-mcq-error="">{error}</p>}
    </section>
  );
}
