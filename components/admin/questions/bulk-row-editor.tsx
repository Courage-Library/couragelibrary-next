"use client";

import React from "react";
import { studioControl } from "@/components/admin/studio/studio-page";
import { closestTopics, type TopicRef } from "@/lib/admin/bulk-check";
import type { RowPatch } from "@/lib/admin/csv-row-edit";
import { difficultyFromRightPct, parseRightPct } from "@/lib/questions/past-paper";
import { QF_MIN_EXPLANATION_CHARS } from "@/types/question-factory";

/**
 * STEP3-ALIGN — fix one row of the CSV in step 3: explanation, correct answer, difficulty, topic (only from the section's own
 * list). It edits a draft; "Save row" hands the changed cells to the page, which rewrites that row of the pasted CSV and runs
 * the same checks again. It decides nothing: a short explanation can be saved and the checks refuse it. Every text is a form
 * value or a React text node, never HTML. Gate: scripts/test_step3_align.cjs.
 * IMPORTER-POLISH-B: right_pct decides the difficulty that is stored, so the field then only shows it.
 */
const LEVELS = ["easy", "medium", "hard"] as const;
const LETTERS = ["A", "B", "C", "D"] as const;

/** the cells of the draft that differ from the row (the CSV parser trims every cell, so the ends do not count) */
export function changedCells(row: Record<string, string>, draft: RowPatch): RowPatch {
  return Object.fromEntries(Object.entries(draft).flatMap(([k, v]) => (v !== undefined && v.trim() !== (row[k] ?? "").trim() ? [[k, v.trim()]] : [])));
}

export function RowEditor({
  row,
  n,
  draft,
  onDraft,
  topics,
  topicId,
  topicOk,
  sectionName,
  busy,
  onSave,
}: {
  row: Record<string, string>;
  /** the row's number on the page (1 = the first question) */
  n: number;
  draft: RowPatch;
  onDraft: (d: RowPatch) => void;
  /** the section's topics; null = still loading */
  topics: ReadonlyArray<TopicRef> | null;
  /** the topic of the list the row names, or null */
  topicId: string | null;
  /** false = the checks did not find the row's topic */
  topicOk: boolean;
  sectionName: string;
  busy: boolean;
  onSave: (patch: RowPatch) => void;
}) {
  const id = `bulk-fix-${n}`;
  const text = draft.explanation ?? row.explanation ?? "";
  const answer = (draft.correct_answer ?? row.correct_answer ?? "").trim().toUpperCase();
  const level = (draft.difficulty ?? row.difficulty ?? "").trim().toLowerCase();
  const pct = parseRightPct(row.right_pct);
  const pctLevel = pct.ok && pct.value !== null ? difficultyFromRightPct(pct.value) : null;
  // a wrong word in the CSV's own difficulty still blocks the CSV: then it must be fixed here
  const locked = pctLevel !== null && (level === "" || LEVELS.some((l) => l === level));
  const shownLevel = locked && pctLevel ? pctLevel : level;
  const topic = draft.topic !== undefined ? draft.topic : (topics?.find((t) => t.id === topicId)?.name ?? "");
  const patch = changedCells(row, draft);
  const length = text.trim().length;
  const close = topics && topicId === null ? closestTopics(row.topic ?? "", topics) : [];
  const label = "block text-[13px] font-semibold text-fg";

  return (
    <form
      aria-label={`Fix row ${n}`}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && Object.keys(patch).length > 0) onSave(patch);
      }}
      data-bulk-editor=""
    >
      <div>
        <label htmlFor={`${id}-explanation`} className={label}>Explanation</label>
        <textarea
          id={`${id}-explanation`}
          value={text}
          onChange={(e) => onDraft({ ...draft, explanation: e.target.value })}
          rows={3}
          aria-describedby={`${id}-count`}
          className={`${studioControl} mt-1 py-2 text-[14px]`}
        />
        <p id={`${id}-count`} className={`text-[13px] ${length < QF_MIN_EXPLANATION_CHARS ? "text-danger-700" : "text-fg-secondary"}`}>
          {length} characters · at least {QF_MIN_EXPLANATION_CHARS} needed
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <fieldset>
          <legend className={label}>Correct answer</legend>
          <div className="mt-1 flex gap-2">
            {LETTERS.map((k) => (
              <label key={k} className={`relative inline-flex min-h-10 min-w-11 cursor-pointer items-center justify-center rounded-full border px-3 text-[14px] font-semibold focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary-700 max-md:min-h-11 ${answer === k ? "border-primary-700 bg-primary-50 text-primary-800" : "border-line bg-surface text-fg"}`}>
                <input type="radio" name={`${id}-answer`} value={k} checked={answer === k} onChange={() => onDraft({ ...draft, correct_answer: k })} className="pointer-events-none absolute opacity-0" />
                {k}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor={`${id}-difficulty`} className={label}>
            Difficulty{locked && <span className="font-normal text-fg-secondary"> · set by % answered right</span>}
          </label>
          <select id={`${id}-difficulty`} value={LEVELS.find((l) => l === shownLevel) ?? ""} disabled={locked} onChange={(e) => onDraft({ ...draft, difficulty: e.target.value })} className={`${studioControl} mt-1 disabled:cursor-not-allowed disabled:bg-ink-100 disabled:text-fg-secondary`}>
            {!LEVELS.some((l) => l === shownLevel) && <option value="">Pick…</option>}
            {LEVELS.map((l) => (
              <option key={l} value={l}>{l.charAt(0).toUpperCase() + l.slice(1)}</option>
            ))}
          </select>
        </div>
        <div className="min-w-0 max-w-full">
          <label htmlFor={`${id}-topic`} className={label}>
            Topic{!topicOk && (row.topic ?? "").trim() ? <span className="font-normal text-danger-700"> · “{row.topic}” is not in the list</span> : null}
          </label>
          {topics ? (
            <select id={`${id}-topic`} value={topic} onChange={(e) => onDraft({ ...draft, topic: e.target.value || undefined })} className={`${studioControl} mt-1`} data-bulk-pick="">
              {topicId === null && <option value="">{topicOk && row.topic ? row.topic : "Pick a topic…"}</option>}
              {close.length > 0 && (
                <optgroup label="Closest">
                  {close.map((t) => (
                    <option key={`c-${t.id}`} value={t.name}>{t.name}</option>
                  ))}
                </optgroup>
              )}
              <optgroup label={`All topics${sectionName ? ` in ${sectionName}` : ""}`}>
                {topics.map((t) => (
                  <option key={t.id} value={t.name}>{t.name}</option>
                ))}
              </optgroup>
            </select>
          ) : (
            <p id={`${id}-topic`} className="flex min-h-10 items-center text-[13px] text-fg-secondary">{row.topic || "No topic"} · loading the topics…</p>
          )}
        </div>
        <button type="submit" disabled={busy || Object.keys(patch).length === 0} className="adm-btn-secondary adm-btn-sm focus-ring inline-flex min-h-10 items-center rounded-control border border-line bg-surface px-4 text-[14px] font-semibold text-fg disabled:cursor-not-allowed disabled:opacity-50" data-bulk-save-row="">
          {busy ? "Checking…" : "Save row"}
        </button>
      </div>
    </form>
  );
}
