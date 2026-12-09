"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { actionErrorMessage } from "@/lib/actions/action-result";
import type { SubtopicMapScreen, TopicGroup, PendingSuggestion, QuestionBrief } from "@/services/questions/subtopic-map.service";
import { applySubtopicsAction, storeSubtopicAiAction, subtopicAiPromptAction, suggestSubtopicKeywordsAction } from "@/app/(site)/admin/questions/subtopics/actions";
import { Chip, btn, btnPrimary, card, crumbLink } from "@/components/admin/syllabus/exam-intake/ui";

/**
 * QUESTION-SUBTOPIC-MAP (migration 164): the review screen. Grouped by topic; pending suggestions (keyword, single
 * subtopic, AI) are approved, changed or skipped in bulk; questions without any suggestion get a subtopic by hand or
 * through the AI paste flow (copy the prompt, paste the answer: checked strictly, stored as suggestions, never applied).
 * Every write goes through applySubtopicsAction → fn_question_subtopic_apply (audited, refuses another topic's
 * subtopic). Evidence and AI reasons are untrusted data: rendered as plain text only.
 */
const SOURCE_LABEL: Record<PendingSuggestion["source"], string> = { keyword: "Keyword", single_subtopic: "Only subtopic", ai: "AI" };
const SOURCE_TONE: Record<PendingSuggestion["source"], "blue" | "green" | "amber"> = { keyword: "blue", single_subtopic: "green", ai: "amber" };

type Notice = { tone: "ok" | "error"; text: string; details?: string[] } | null;

function Message({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <div role={notice.tone === "error" ? "alert" : "status"} className={`text-body-sm ${notice.tone === "error" ? "text-danger-700" : "text-success-800"}`} data-subtopic-notice="">
      <p>{notice.text}</p>
      {notice.details?.length ? (
        <ul className="ml-5 list-disc">
          {notice.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function QuestionText({ q }: { q: QuestionBrief | undefined }) {
  if (!q) return <span className="text-fg-secondary">Question not found</span>;
  return (
    <span className="block" data-content-display="" lang={q.language === "hi" ? "hi" : "en"}>
      {q.preview || "(no text)"}
    </span>
  );
}

function TopicSection({ group }: { group: TopicGroup }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const qById = useMemo(() => new Map(group.questions.map((q) => [q.id, q])), [group.questions]);
  const subName = useMemo(() => new Map(group.subtopics.map((s) => [s.id, s.name])), [group.subtopics]);
  const withPending = useMemo(() => new Set(group.pending.map((p) => p.questionId)), [group.pending]);
  const unmapped = group.questions.filter((q) => !q.subtopicId && !withPending.has(q.id));

  // pending suggestions: selection + the chosen subtopic (defaults to the suggested one)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [choice, setChoice] = useState<Record<string, string>>({});
  // questions without a suggestion: the chosen subtopic
  const [manual, setManual] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice>(null);
  // AI paste flow
  const [prompt, setPrompt] = useState<{ text: string; count: number; remaining: number } | null>(null);
  const [paste, setPaste] = useState("");

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allSelected = group.pending.length > 0 && group.pending.every((p) => selected.has(p.id));

  const run = (fn: () => Promise<unknown>, ok: (r: any) => string) =>
    startTransition(async () => {
      const r = (await fn()) as any;
      if (r && r.success) {
        setNotice({ tone: "ok", text: ok(r.data) });
        setSelected(new Set());
        setManual({});
        router.refresh();
      } else {
        const details = Array.isArray(r?.errors) ? r.errors.map((e: { path: string; message: string }) => `${e.path}: ${e.message}`) : undefined;
        setNotice({ tone: "error", text: actionErrorMessage(r), details });
      }
    });

  const review = (mode: "approve" | "skip") => {
    const rows = group.pending.filter((p) => selected.has(p.id));
    const questions = rows.map((p) => p.questionId);
    if (new Set(questions).size !== questions.length) {
      setNotice({ tone: "error", text: "Two suggestions of the same question are selected. Select one per question." });
      return;
    }
    const items = rows.map((p) => {
      if (mode === "skip") return { questionId: p.questionId, action: "skip" as const, suggestionId: p.id };
      const pick = choice[p.id] ?? p.subtopicId;
      return pick === p.subtopicId
        ? { questionId: p.questionId, action: "approve" as const, suggestionId: p.id }
        : { questionId: p.questionId, action: "change" as const, suggestionId: p.id, subtopicId: pick };
    });
    run(() => applySubtopicsAction(items), (d) => (mode === "skip" ? `${d.skipped} suggestion(s) skipped.` : `${d.set} question(s) got their subtopic.`));
  };

  const setManualSubtopics = () => {
    const items = Object.entries(manual)
      .filter(([, s]) => s)
      .map(([questionId, subtopicId]) => ({ questionId, action: "change" as const, subtopicId }));
    if (!items.length) {
      setNotice({ tone: "error", text: "Choose a subtopic for at least one question." });
      return;
    }
    run(() => applySubtopicsAction(items), (d) => `${d.set} question(s) got their subtopic.`);
  };

  const getPrompt = () =>
    startTransition(async () => {
      const r = (await subtopicAiPromptAction(group.topicId)) as any;
      if (r && r.success) {
        setPrompt({ text: r.data.prompt, count: r.data.questionIds.length, remaining: r.data.remaining });
        setNotice(null);
        try {
          await navigator.clipboard.writeText(r.data.prompt);
          setNotice({ tone: "ok", text: `Prompt for ${r.data.questionIds.length} question(s) copied. Paste the AI's answer below.` });
        } catch {
          setNotice({ tone: "ok", text: "Prompt ready: select the text below and copy it." });
        }
      } else setNotice({ tone: "error", text: actionErrorMessage(r) });
    });

  const storeAi = () =>
    run(() => storeSubtopicAiAction(group.topicId, paste), (d) => {
      setPaste("");
      setPrompt(null);
      return `${d.stored} AI suggestion(s) stored for review${d.noFit ? `; ${d.noFit} without a fitting subtopic` : ""}${d.alreadyPending ? `; ${d.alreadyPending} already had one` : ""}. Nothing was applied.`;
    });

  const sid = (s: string) => `${group.topicId}-${s}`;

  return (
    <details className={`${card} flex flex-col gap-3`} data-subtopic-topic={group.topicId}>
      <summary className="cursor-pointer text-[15px] font-semibold">
        {group.topicName}
        <span className="font-normal text-fg-secondary">
          {group.subjectName ? ` · ${group.subjectName}` : ""} · {group.withSubtopic} of {group.total} with a subtopic
          {group.pending.length ? ` · ${group.pending.length} to review` : ""}
          {group.subtopics.length === 0 ? " · no subtopic in the master tree" : ""}
        </span>
      </summary>

      <Message notice={notice} />

      {group.pending.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby={sid("pending-h")}>
          <h3 id={sid("pending-h")} className="text-body-sm font-semibold">
            Suggestions to review ({group.pending.length})
          </h3>
          <table className="w-full text-body-sm">
            <thead>
              <tr className="text-left text-fg-secondary">
                <th scope="col" className="w-10 p-1">
                  <input
                    type="checkbox"
                    aria-label="Select every suggestion of this topic"
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(group.pending.map((p) => p.id)))}
                  />
                </th>
                <th scope="col" className="p-1">Question</th>
                <th scope="col" className="p-1">Suggestion and evidence</th>
                <th scope="col" className="p-1">Subtopic</th>
              </tr>
            </thead>
            <tbody>
              {group.pending.map((p) => (
                <tr key={p.id} className="border-t border-line align-top" data-subtopic-suggestion={p.id}>
                  <td className="p-1">
                    <input type="checkbox" aria-label="Select this suggestion" checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                  </td>
                  <td className="p-1">
                    <QuestionText q={qById.get(p.questionId)} />
                  </td>
                  <td className="p-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <Chip tone={SOURCE_TONE[p.source]}>{SOURCE_LABEL[p.source]}</Chip>
                      <span className="font-semibold">{subName.get(p.subtopicId) ?? "Unknown subtopic"}</span>
                    </span>
                    <span className="block text-fg-secondary">{p.evidence}</span>
                  </td>
                  <td className="p-1">
                    <label className="sr-only" htmlFor={sid(`pick-${p.id}`)}>
                      Subtopic for this question
                    </label>
                    <select
                      id={sid(`pick-${p.id}`)}
                      className="min-h-11 rounded-input border border-line-control bg-surface px-2"
                      value={choice[p.id] ?? p.subtopicId}
                      onChange={(e) => setChoice((c) => ({ ...c, [p.id]: e.target.value }))}
                    >
                      {group.subtopics.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={btnPrimary} disabled={pending || selected.size === 0} onClick={() => review("approve")} data-subtopic-approve="">
              Approve selected ({selected.size})
            </button>
            <button type="button" className={btn} disabled={pending || selected.size === 0} onClick={() => review("skip")} data-subtopic-skip="">
              Skip selected
            </button>
          </div>
          <p className="text-body-sm text-fg-secondary">A changed subtopic in the last column is saved as a change. Nothing is saved until you approve.</p>
        </section>
      )}

      {unmapped.length > 0 && group.subtopics.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby={sid("manual-h")}>
          <h3 id={sid("manual-h")} className="text-body-sm font-semibold">
            Without a suggestion ({unmapped.length})
          </h3>
          <ul className="flex list-none flex-col gap-2 p-0">
            {unmapped.map((q) => (
              <li key={q.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-line pt-2" data-subtopic-unmapped={q.id}>
                <span className="max-w-prose flex-1">
                  <QuestionText q={q} />
                </span>
                <span>
                  <label className="sr-only" htmlFor={sid(`manual-${q.id}`)}>
                    Subtopic for this question
                  </label>
                  <select
                    id={sid(`manual-${q.id}`)}
                    className="min-h-11 rounded-input border border-line-control bg-surface px-2"
                    value={manual[q.id] ?? ""}
                    onChange={(e) => setManual((m) => ({ ...m, [q.id]: e.target.value }))}
                  >
                    <option value="">Not set</option>
                    {group.subtopics.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={btnPrimary} disabled={pending} onClick={setManualSubtopics} data-subtopic-set="">
              Save the chosen subtopics
            </button>
            <button type="button" className={btn} disabled={pending} onClick={getPrompt} data-subtopic-ai-prompt="">
              Copy AI prompt
            </button>
          </div>
          {prompt && (
            <div className="flex flex-col gap-2" data-subtopic-ai="">
              <label htmlFor={sid("prompt")} className="text-body-sm font-semibold">
                Prompt for {prompt.count} question(s){prompt.remaining ? ` (${prompt.remaining} more after these)` : ""}
              </label>
              <textarea id={sid("prompt")} readOnly className="min-h-32 w-full rounded-input border border-line-control bg-surface p-2 font-mono text-[12px]" value={prompt.text} />
              <label htmlFor={sid("paste")} className="text-body-sm font-semibold">
                Paste the AI&apos;s answer
              </label>
              <textarea
                id={sid("paste")}
                className="min-h-32 w-full rounded-input border border-line-control bg-surface p-2 font-mono text-[12px]"
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                placeholder='{ "contract": "question-subtopic-map", … }'
                spellCheck={false}
              />
              <p className="text-body-sm text-fg-secondary">The answer is checked strictly and stored as suggestions to review. Nothing is applied until you approve.</p>
              <div>
                <button type="button" className={btnPrimary} disabled={pending || !paste.trim()} onClick={storeAi} data-subtopic-ai-store="">
                  Check and store as suggestions
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </details>
  );
}

export function SubtopicMapReview({ screen, loadError }: { screen: SubtopicMapScreen | null; loadError: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);
  const [onlyOpen, setOnlyOpen] = useState(true);

  if (!screen) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">Question subtopics</h1>
        <p role="alert" className="text-danger-700">{loadError || "The questions could not be loaded."}</p>
      </div>
    );
  }

  const suggest = () =>
    startTransition(async () => {
      const r = (await suggestSubtopicKeywordsAction()) as any;
      if (r && r.success) {
        const d = r.data;
        setNotice({ tone: "ok", text: `${d.stored} suggestion(s) stored for review (${d.single} from topics with one subtopic, ${d.matched} keyword matches). ${d.ambiguous} unclear and ${d.none} without a match: use the AI prompt or choose by hand.` });
        router.refresh();
      } else setNotice({ tone: "error", text: actionErrorMessage(r) });
    });

  const topics = onlyOpen ? screen.topics.filter((t) => t.withSubtopic < t.total) : screen.topics;

  return (
    <div className="flex flex-col gap-5" data-admin-subtopics="">
      <div>
        <p className="text-body-sm">
          <Link className={crumbLink} href="/admin/questions">
            Questions
          </Link>{" "}
          › Subtopics
        </p>
        <h1 className="text-xl font-semibold">Question subtopics</h1>
        <p className="text-body-sm text-fg-secondary">
          {screen.exams.length
            ? `A question of ${screen.exams.map((e) => e.title).join(", ")} is published only with its subtopic.`
            : "No exam requires a subtopic before publishing."}{" "}
          {screen.totals.withSubtopic} of {screen.totals.questions} questions have a subtopic · {screen.totals.pending} suggestion(s) to review.
        </p>
      </div>

      <section className={`${card} flex flex-wrap items-center justify-between gap-3`}>
        <p className="max-w-prose text-body-sm">
          Find keyword suggestions for every question without a subtopic. They are stored for review with their evidence; nothing is applied
          until you approve it.
        </p>
        <button type="button" className={btnPrimary} disabled={pending || !screen.exams.length} onClick={suggest} data-subtopic-suggest="">
          {pending ? "Working…" : "Find keyword suggestions"}
        </button>
      </section>

      <Message notice={notice} />

      <label className="flex items-center gap-2 text-body-sm">
        <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
        Only topics with questions still without a subtopic
      </label>

      {topics.length === 0 ? (
        <p className="text-body-sm text-fg-secondary">Every listed question has its subtopic.</p>
      ) : (
        topics.map((g) => <TopicSection key={g.topicId} group={g} />)
      )}
    </div>
  );
}
