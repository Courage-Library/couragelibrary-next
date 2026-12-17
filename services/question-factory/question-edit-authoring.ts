/**
 * COURAGE LIBRARY — QUESTION EDIT: STORED AUTHORING DATA
 * QUESTION-EDIT-FIX (owner, 2026-12-16)
 *
 * No edit form shows every authoring field (bulk-import source, wrong-option explanations, mistake type, the past paper's
 * tier / shift / reference, "adapted from"). An edit or a revision therefore KEEPS what the form does not send.
 * Pure functions: no database, no gate. The item still passes every gate after keepStoredPastPaper().
 */

import type { QuestionAuthoringItem, QuestionLifecycleStatus, QuestionPyqProvenance } from '@/types/question-factory';

type Stored = Record<string, unknown>;

const asObject = (v: unknown): Stored | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Stored) : null);

/**
 * Before the gates. The forms show only the past paper's exam and year:
 *  - same exam and year as stored → the stored block (with its tier, shift, exam date and reference) stays; a shift or an exam
 *    date the form DID send (the Bank form, IMPORTER-POLISH-B) replaces the stored one, also when it was emptied (null);
 *  - a stored ADAPTED question sent as a plain original (the Bank form cannot show "adapted") stays ADAPTED.
 * A changed or cleared past paper is the editor's decision and is taken as sent.
 */
export function keepStoredPastPaper(item: QuestionAuthoringItem, stored: Stored): QuestionAuthoringItem {
  const pyq = asObject(stored.pyq) as QuestionPyqProvenance | null;
  if (item.pyq) {
    const same = !!pyq && pyq.examSlug === item.pyq.examSlug && pyq.year === item.pyq.year;
    if (!same) return item;
    const { shift, examDate } = item.pyq;
    return { ...item, pyq: { ...pyq, ...(shift !== undefined ? { shift } : {}), ...(examDate !== undefined ? { examDate } : {}) } };
  }
  if (stored.sourceType === 'ADAPTED' && item.sourceType === 'ORIGINAL') {
    return { ...item, sourceType: 'ADAPTED', ...(pyq ? { pyq } : {}) };
  }
  return item;
}

/**
 * IMPORTER-POLISH-B: "AI-written" is a staff-only mark of the import (authoring_metadata.importInfo.explanationAi). It stands
 * until a reviewer approves the version: the checklist they tick includes the explanation.
 */
export function explanationIsAi(stored: Stored, status: QuestionLifecycleStatus): boolean {
  return asObject(stored.importInfo)?.explanationAi === true && (status === 'DRAFT' || status === 'IN_REVIEW' || status === 'CHANGES_REQUESTED');
}

/** A revision of a PUBLISHED version starts from an approved explanation, so the mark does not come back. */
export function withoutAiMark(stored: Stored): Stored {
  const info = asObject(stored.importInfo);
  if (!info || !('explanationAi' in info)) return stored;
  const { explanationAi: _approved, ...rest } = info;
  void _approved;
  return { ...stored, importInfo: rest };
}

/**
 * After the gates: what is written to authoring_metadata. Everything the form sent wins; a stored field it did not send
 * stays. The past paper is the exception: the forms do show it, so none sent means it was cleared.
 */
export function mergeAuthoringMetadata(stored: Stored, sent: Stored): Stored {
  const merged: Stored = { ...stored };
  for (const [key, value] of Object.entries(sent)) {
    if ((value === null || value === undefined) && key !== 'pyq') merged[key] = stored[key] ?? null;
    else merged[key] = value;
  }
  return merged;
}
