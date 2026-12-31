/**
 * CA-PREPUBLISH (CA-STUDIO-B2, owner D1–D3, 2026-12-31): how a draft save treats the four article mappings.
 *
 * - A mapping list that is MISSING from the save keeps the stored mappings exactly as they are.
 * - A list that is present is the complete wanted list: only rows that are gone from it are removed, only new rows are
 *   added, and a kept row changes only the values the list actually carries (a value left out keeps the stored one).
 * - Nothing here touches the database: the service reads the stored rows, asks for a plan, refuses or applies it.
 *
 * Mappings belong to the article, not to a version, so while the article has a published version any change to them
 * would change the live page at once (owner D3: refused; per-version mappings = backlog CA-VERSION-MAPPINGS).
 */
import type {
  ExamMappingInput,
  LearningMappingInput,
  QuestionMappingInput,
  TaxonomyMappingInput,
} from '@/types/current-affairs';

export type StoredTaxonomyRow = { taxonomy_node_id: string; is_primary: boolean; relevance_score: number };
export type StoredExamRow = { exam_id: string; relevance_weight: string; is_high_yield: boolean; display_priority: number };
export type StoredLearningRow = { learning_document_id: string; display_order: number };
export type StoredQuestionRow = { question_id: string; display_order: number };

export type StoredMappings = {
  taxonomy: StoredTaxonomyRow[];
  exam: StoredExamRow[];
  learning: StoredLearningRow[];
  question: StoredQuestionRow[];
};

/** the mapping part of a save: each list may be left out (= keep) */
export type MappingLists = {
  taxonomyMappings?: TaxonomyMappingInput[];
  examMappings?: ExamMappingInput[];
  learningMappings?: LearningMappingInput[];
  questionMappings?: QuestionMappingInput[];
};

export type MappingKind = keyof StoredMappings;

export const MAPPING_TABLES = {
  taxonomy: { table: 'current_affairs_taxonomy_mappings', key: 'taxonomy_node_id' },
  exam: { table: 'current_affairs_exam_mappings', key: 'exam_id' },
  learning: { table: 'current_affairs_learning_mappings', key: 'learning_document_id' },
  question: { table: 'current_affairs_question_mappings', key: 'question_id' },
} as const;

type Row = Record<string, string | number | boolean>;

export type MappingPlan = {
  kind: MappingKind;
  /** stored keys to remove (only rows that are gone from the wanted list) */
  remove: string[];
  /** new rows, without article_id (the service adds it) */
  insert: Row[];
  /** kept rows whose carried values differ: key + only the changed columns */
  update: Array<{ key: string; patch: Row }>;
};

export type SavePlan = { plans: MappingPlan[]; changed: boolean };

const WEIGHTS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const id = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** one wanted list against the stored rows; `undefined` = the list was left out = no plan */
function planOne<W, S extends Row>(
  kind: MappingKind,
  wanted: W[] | undefined,
  stored: S[],
  keyOf: (w: W) => string,
  /** the full row for a new mapping (defaults as the import path writes them) */
  fresh: (w: W) => Row,
  /** only the columns the wanted entry actually carries */
  carried: (w: W) => Row
): MappingPlan | null {
  if (wanted === undefined) return null;
  const col = MAPPING_TABLES[kind].key;
  const byKey = new Map<string, W>();
  for (const w of Array.isArray(wanted) ? wanted : []) {
    const k = keyOf(w);
    if (k && !byKey.has(k)) byKey.set(k, w);
  }
  const storedByKey = new Map(stored.map((s) => [String(s[col]), s]));
  const remove = [...storedByKey.keys()].filter((k) => !byKey.has(k));
  const insert: Row[] = [];
  const update: Array<{ key: string; patch: Row }> = [];
  for (const [k, w] of byKey) {
    const s = storedByKey.get(k);
    if (!s) {
      insert.push({ [col]: k, ...fresh(w) });
      continue;
    }
    const patch: Row = {};
    for (const [c, v] of Object.entries(carried(w))) if (s[c] !== v) patch[c] = v;
    if (Object.keys(patch).length > 0) update.push({ key: k, patch });
  }
  return { kind, remove, insert, update };
}

export function planMappingSave(lists: MappingLists, stored: StoredMappings): SavePlan {
  const def = <T>(v: T | undefined, d: T) => (v === undefined ? d : v);
  const plans = [
    planOne<TaxonomyMappingInput, StoredTaxonomyRow>(
      'taxonomy',
      lists.taxonomyMappings,
      stored.taxonomy,
      (w) => id(w?.taxonomyNodeId),
      (w) => ({ is_primary: Boolean(w.isPrimary), relevance_score: w.relevanceScore || 1.0 }),
      (w) => ({
        ...(w.isPrimary !== undefined ? { is_primary: Boolean(w.isPrimary) } : {}),
        ...(w.relevanceScore !== undefined ? { relevance_score: w.relevanceScore || 1.0 } : {}),
      })
    ),
    planOne<ExamMappingInput, StoredExamRow>(
      'exam',
      lists.examMappings,
      stored.exam,
      (w) => id(w?.examId),
      (w) => ({
        relevance_weight: WEIGHTS.includes(String(w.relevanceWeight)) ? String(w.relevanceWeight) : 'MEDIUM',
        is_high_yield: Boolean(w.isHighYield),
        display_priority: def(w.displayPriority, 100) || 100,
      }),
      (w) => ({
        ...(WEIGHTS.includes(String(w.relevanceWeight)) ? { relevance_weight: String(w.relevanceWeight) } : {}),
        ...(w.isHighYield !== undefined ? { is_high_yield: Boolean(w.isHighYield) } : {}),
        ...(w.displayPriority !== undefined ? { display_priority: w.displayPriority || 100 } : {}),
      })
    ),
    planOne<LearningMappingInput, StoredLearningRow>(
      'learning',
      lists.learningMappings,
      stored.learning,
      (w) => id(w?.learningDocumentId),
      (w) => ({ display_order: w.displayOrder || 1 }),
      (w): Row => (w.displayOrder !== undefined ? { display_order: w.displayOrder || 1 } : {})
    ),
    planOne<QuestionMappingInput, StoredQuestionRow>(
      'question',
      lists.questionMappings,
      stored.question,
      (w) => id(w?.questionId),
      (w) => ({ display_order: w.displayOrder || 1 }),
      (w): Row => (w.displayOrder !== undefined ? { display_order: w.displayOrder || 1 } : {})
    ),
  ].filter((p): p is MappingPlan => p !== null);
  const changed = plans.some((p) => p.remove.length + p.insert.length + p.update.length > 0);
  return { plans, changed };
}

/** the stored taxonomy rows as the gates expect them (used when the save leaves the taxonomy list out) */
export function storedTaxonomyAsInput(rows: StoredTaxonomyRow[]): TaxonomyMappingInput[] {
  return rows.map((r) => ({ taxonomyNodeId: r.taxonomy_node_id, isPrimary: Boolean(r.is_primary), relevanceScore: r.relevance_score }));
}

/** the version statuses a save may change (owner D2); a published version is never edited (corrections = new version) */
export const EDITABLE_VERSION_STATUSES = ['DRAFT', 'IN_REVIEW'] as const;
export const isEditableVersionStatus = (s: unknown) => (EDITABLE_VERSION_STATUSES as readonly string[]).includes(String(s));
