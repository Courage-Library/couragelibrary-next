/**
 * COURAGE LIBRARY — QUESTION EDIT: STORED AUTHORING DATA
 * QUESTION-EDIT-FIX (owner, 2026-12-16)
 *
 * No edit form shows every authoring field (bulk-import source, wrong-option explanations, mistake type, the past paper's
 * tier / shift / reference, "adapted from"). An edit or a revision therefore KEEPS what the form does not send.
 * Pure functions: no database, no gate. The item still passes every gate after keepStoredPastPaper().
 */

import type { QuestionAuthoringItem, QuestionPyqProvenance } from '@/types/question-factory';

type Stored = Record<string, unknown>;

const asObject = (v: unknown): Stored | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Stored) : null);

/**
 * Before the gates. The forms show only the past paper's exam and year:
 *  - same exam and year as stored → the stored block (with its tier, shift and reference) stays;
 *  - a stored ADAPTED question sent as a plain original (the Bank form cannot show "adapted") stays ADAPTED.
 * A changed or cleared past paper is the editor's decision and is taken as sent.
 */
export function keepStoredPastPaper(item: QuestionAuthoringItem, stored: Stored): QuestionAuthoringItem {
  const pyq = asObject(stored.pyq) as QuestionPyqProvenance | null;
  if (item.pyq) {
    const same = !!pyq && pyq.examSlug === item.pyq.examSlug && pyq.year === item.pyq.year;
    return same ? { ...item, pyq } : item;
  }
  if (stored.sourceType === 'ADAPTED' && item.sourceType === 'ORIGINAL') {
    return { ...item, sourceType: 'ADAPTED', ...(pyq ? { pyq } : {}) };
  }
  return item;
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
