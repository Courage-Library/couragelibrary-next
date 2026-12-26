/**
 * COURAGE LIBRARY — QUESTION FACTORY IMPORTER
 * Phase QF-1: Question Factory Core
 *
 * Untrusted input (external-AI JSON or CSV rows) → 5 gates → DRAFT versions.
 *
 * MODES:
 * - dry-run: parses, runs all gates, returns the full report. ZERO writes.
 * - commit:  runs all gates again, then sends ONLY accepted items to
 *            fn_import_question_drafts (one atomic SQL call per batch).
 *            Rejected items are reported, never written. Nothing is ever published here.
 *
 * Server-only: must never be imported from a "use client" module.
 */

import {
  QuestionAuthoringItem,
  QuestionAuthoringSpec,
  QuestionBatchGateReport,
  QuestionFactoryError,
  QuestionImportMode,
  QuestionImportResult,
  QuestionOrigin,
  QF_MAX_PAYLOAD_BYTES,
} from '@/types/question-factory';
import { QuestionValidationService, QuestionGateLookups } from './question-validation.service';
import { QuestionTaxonomyResolver } from './question-taxonomy-resolver';
import { QuestionContextBuilder } from './question-context-builder.service';
import { figureKey, QUESTION_IMAGE_BUCKET, QUESTION_IMAGE_FOLDER } from '@/lib/images/question-image';
import { readAllRows } from '@/lib/supabase/page-all';
import { checksumText } from '@/lib/questions/duplicate-rule';
import type { PassageKind } from '@/lib/questions/passage-set';

type SupabaseLike = any;

/** The most stored questions one duplicate check compares with. More than this, or a page that fails, THROWS: the gate then
 *  refuses the row (IMPORTER-POLISH-A; before, the API's 1,000-row limit cut the list without a word). */
export const MAX_STEMS_FOR_DUPLICATE_CHECK = 20_000;
const IMAGE_LOOKUPS_AT_ONCE = 5;

/** Which of these content hashes have no file in our bucket. Only a definite "not found" counts as missing; any other
 *  failure throws (the gate then refuses the row). Asks for names only; nothing is downloaded. */
export async function findMissingQuestionImages(supabase: SupabaseLike, hashes: string[]): Promise<string[]> {
  const bucket = supabase.storage.from(QUESTION_IMAGE_BUCKET);
  const missing: string[] = [];
  for (let i = 0; i < hashes.length; i += IMAGE_LOOKUPS_AT_ONCE) {
    await Promise.all(
      hashes.slice(i, i + IMAGE_LOOKUPS_AT_ONCE).map(async (hash) => {
        const { data, error } = await bucket.list(QUESTION_IMAGE_FOLDER, { limit: 2, search: `${hash}.webp` });
        if (error) throw new Error(error.message);
        if (!Array.isArray(data)) throw new Error('unexpected image response');
        if (!data.some((f: { name: string }) => f.name === `${hash}.webp`)) missing.push(hash);
      })
    );
  }
  return missing;
}

export interface QuestionImportParams {
  mode: QuestionImportMode;
  origin: Extract<QuestionOrigin, 'AI_EXTERNAL' | 'CSV_IMPORT' | 'MANUAL'>;
  actorId: string;
  supabase: SupabaseLike;
  /** Raw pasted text (AI flow). Either rawInput or spec must be provided. */
  rawInput?: string;
  /** Pre-built spec (CSV / manual flows). */
  spec?: unknown;
  /** Test seam: override DB-backed lookups. */
  lookups?: QuestionGateLookups;
  currentYear?: number;
  /**
   * Server-side import provenance per item (keyed by clientRef), e.g. a bulk import's source reference and review flags.
   * Stored as authoring_metadata.importInfo; NOT part of the item contract, so it never bypasses or changes a gate.
   */
  itemMetadata?: Record<string, Record<string, unknown>>;
  /**
   * PASSAGE-GROUPS P1: the items are ONE passage set (2–10, in the set's order) and this is its passage. The gates read each
   * question with it; commit writes the whole set with fn_import_passage_set, or nothing (one bad item = the set is refused).
   */
  passage?: { key: string; kind: PassageKind; title: string | null; text: string };
}

/** Extracts the JSON payload from a single ```json fenced block, or accepts bare JSON. */
export function extractJsonPayload(rawInput: string): string {
  const text = String(rawInput || '').trim();
  const fences = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/gi);
  if (fences && fences.length > 1) {
    throw new QuestionFactoryError('MULTIPLE_JSON_BLOCKS', 'Paste exactly one fenced JSON block.');
  }
  const fenced = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  return (fenced ? fenced[1] : text).trim();
}

interface StoredStemRow {
  id: string;
  question_id: string;
  question_text: string;
  question_image_url?: string | null;
  content_checksum?: string | null;
  question_options?: Array<{ option_key?: string | null; option_text?: string | null; option_image_url: string | null }> | null;
  question_answers?: { correct_option_key?: string | null } | Array<{ correct_option_key?: string | null }> | null;
  questions?: StoredStemQuestion | StoredStemQuestion[] | null;
  /** PASSAGE-GROUPS P1 (190): the passage of a question of a set */
  passage_versions?: { passage_text?: string | null } | Array<{ passage_text?: string | null }> | null;
}
interface StoredStemQuestion {
  topics?: { name?: string } | Array<{ name?: string }> | null;
  exams?: { title?: string | null } | Array<{ title?: string | null }> | null;
}
const firstOf = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

/** IMPORTER-FIXPACK: what the duplicate rule compares of a stored version (lib/questions/duplicate-rule.ts) */
function storedForDuplicates(r: StoredStemRow) {
  const q = firstOf(r.questions);
  return {
    versionId: r.id,
    questionId: r.question_id,
    stem: r.question_text,
    figures: figureKey({ question_image_url: r.question_image_url, options: r.question_options }),
    figureUrl: r.question_image_url ?? null,
    checksum: r.content_checksum ?? null,
    // no options read = unknown (a matching checksum is then refused, fail closed)
    options: Array.isArray(r.question_options)
      ? r.question_options.map((o) => ({ key: String(o.option_key ?? ''), text: o.option_text ?? '', option_image_url: o.option_image_url ?? null }))
      : undefined,
    correctKey: firstOf(r.question_answers)?.correct_option_key ?? null,
    examTitle: firstOf(q?.exams)?.title ?? null,
    topicName: firstOf(q?.topics)?.name ?? null,
    passage: firstOf(r.passage_versions)?.passage_text ?? null,
  };
}
/** the duplicate rule's columns of a version (IMPORTER-FIXPACK: + options, right answer; PASSAGE-GROUPS P1: + its passage) */
const DUPLICATE_COLUMNS = 'id, question_id, question_text, question_image_url, content_checksum, question_options(option_key, option_text, option_image_url), question_answers(correct_option_key), passage_versions(passage_text)';

/** every page, or a throw: an answer that is not a list counts as a failed read, never as "no questions" */
function readEveryStem(label: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<StoredStemRow[]> {
  return readAllRows<StoredStemRow>(
    label,
    async (from, to) => {
      const { data, error } = await page(from, to);
      return Array.isArray(data) ? { data, error } : { data: null, error: error || new Error('unexpected stem response') };
    },
    MAX_STEMS_FOR_DUPLICATE_CHECK
  );
}

export function createDbGateLookups(
  supabase: SupabaseLike,
  options: { excludeQuestionId?: string | null } = {}
): QuestionGateLookups {
  const excludeQuestionId = options.excludeQuestionId ?? null;
  const resolver = new QuestionTaxonomyResolver(supabase);
  return {
    resolveTarget: (target) => resolver.resolveTarget(target),
    rebuildContextHash: (target) => QuestionContextBuilder.rebuildContextHash(supabase, target),
    resolveExamSlug: (slug) => resolver.resolveExamSlug(slug),
    async findExactDuplicates(topicId, stems) {
      const { data, error } = await supabase.rpc('fn_qf_find_exact_duplicates', {
        p_topic_id: topicId,
        p_stems: stems,
        p_exclude_question_id: excludeQuestionId,
      });
      if (error) throw new Error(error.message);
      if (!Array.isArray(data)) throw new Error('unexpected checksum response');
      // EXAM-QUESTION-LINK-1: the duplicate check stays GLOBAL (every exam); name the exam that already has the question
      const dupIds = [...new Set(data.map((r: { duplicate_version_id: string | null }) => r.duplicate_version_id).filter(Boolean))];
      const examOf = new Map<string, string | null>();
      if (dupIds.length > 0) {
        const { data: dups, error: dupErr } = await supabase
          .from('question_versions')
          .select('id, questions!inner(exam_id, exams!questions_exam_id_fkey(title))')
          .in('id', dupIds);
        if (dupErr) throw new Error(dupErr.message);
        for (const d of dups || []) {
          const q = Array.isArray(d.questions) ? d.questions[0] : d.questions;
          const e = q ? (Array.isArray(q.exams) ? q.exams[0] : q.exams) : null;
          examOf.set(d.id, e?.title ?? null);
        }
      }
      return data.map((r: { index: number; checksum: string; duplicate_version_id: string | null }) => ({
        index: r.index,
        checksum: r.checksum,
        duplicateVersionId: r.duplicate_version_id,
        duplicateExamTitle: r.duplicate_version_id ? examOf.get(r.duplicate_version_id) ?? null : null,
      }));
    },
    async listExistingStems(topicId) {
      const rows = await readEveryStem('Questions on this topic', (from, to) =>
        supabase
          .from('question_versions')
          .select(`${DUPLICATE_COLUMNS}, questions!inner(canonical_topic_id, exams!questions_exam_id_fkey(title))`)
          .eq('questions.canonical_topic_id', topicId)
          .neq('lifecycle_status', 'REJECTED')
          .order('id')
          .range(from, to)
      );
      return rows
        .filter((r) => !excludeQuestionId || r.question_id !== excludeQuestionId)
        .map((r) => storedForDuplicates(r));
    },
    async listExamStems(examId, topicId) {
      const rows = await readEveryStem('Questions of this exam', (from, to) =>
        supabase
          .from('question_versions')
          .select(`${DUPLICATE_COLUMNS}, questions!inner(exam_id, canonical_topic_id, topics:canonical_taxonomy_nodes!questions_canonical_topic_id_node_fkey(name))`)
          .eq('questions.exam_id', examId)
          .neq('questions.canonical_topic_id', topicId)
          .neq('lifecycle_status', 'REJECTED')
          .order('id')
          .range(from, to)
      );
      return rows
        .filter((r) => !excludeQuestionId || r.question_id !== excludeQuestionId)
        .map((r) => storedForDuplicates(r));
    },
    findMissingImages: (hashes) => findMissingQuestionImages(supabase, hashes),
    // PASSAGE-GROUPS P1: every passage version that is not rejected, compared with the checksum's own normalisation (the
    // database refuses the same passage again in fn_import_passage_set; this tells the page before the import)
    async findPassageDuplicate(passageText) {
      const want = checksumText(passageText);
      const rows = await readAllRows<{ source_key: string; passage_text: string }>(
        'Passages in the bank',
        async (from, to) => {
          const { data, error } = await supabase
            .from('passage_versions')
            .select('source_key, passage_text')
            .neq('lifecycle_status', 'REJECTED')
            .order('id')
            .range(from, to);
          return Array.isArray(data) ? { data, error } : { data: null, error: error || new Error('unexpected passage response') };
        },
        MAX_STEMS_FOR_DUPLICATE_CHECK
      );
      return rows.find((r) => checksumText(r.passage_text) === want)?.source_key ?? null;
    },
  };
}

export async function fetchCognitiveTrapCodes(supabase: SupabaseLike): Promise<string[]> {
  const { data, error } = await supabase.from('mistake_cognitive_types').select('id').eq('is_active', true);
  if (error) throw new QuestionFactoryError('LOOKUP_FAILED', `Cognitive trap lookup failed: ${error.message}`);
  return (data || []).map((r: { id: string }) => r.id);
}

/** The question figure and the options for the three QF functions; an image key is sent only when there is an image. */
export function toRpcContent(item: QuestionAuthoringItem): Record<string, unknown> {
  return {
    ...(item.question_image_url ? { question_image_url: item.question_image_url } : {}),
    options: item.options.map((o) => ({ key: o.key, text: o.text, ...(o.option_image_url ? { option_image_url: o.option_image_url } : {}) })),
  };
}

/** Maps a gate-approved item to the fn_import_question_drafts item shape. */
export function toImportRpcItem(item: QuestionAuthoringItem, pyqExamId: string | null, warnings: string[], importInfo: Record<string, unknown> | null = null): Record<string, unknown> {
  return {
    client_ref: item.clientRef,
    stem: item.stem,
    language: item.language,
    difficulty: item.difficulty,
    ...toRpcContent(item),
    correct_key: item.correctKey,
    explanation_md: item.explanationMd,
    source_type: item.sourceType,
    pyq: item.pyq
      ? {
          exam_id: pyqExamId,
          exam_slug: item.pyq.examSlug,
          year: item.pyq.year,
          tier: item.pyq.tier ?? null,
          shift: item.pyq.shift ?? null,
          exam_date: item.pyq.examDate ?? null, // 174: question_sources.exam_date
          reference: item.pyq.reference,
        }
      : null,
    ...(item.timeSensitive ? { time_sensitive: true } : {}), // 174: questions.time_sensitive
    authoring_metadata: {
      clientRef: item.clientRef,
      sourceType: item.sourceType,
      distractorRationale: item.distractorRationale ?? null,
      cognitiveTrap: item.cognitiveTrap ?? null,
      pyq: item.pyq ?? null,
      gateWarnings: warnings,
      ...(importInfo ? { importInfo } : {}),
    },
  };
}

export class QuestionFactoryImporterService {
  static async run(params: QuestionImportParams): Promise<QuestionImportResult> {
    const { mode, origin, actorId, supabase } = params;
    const requireContextHash = origin === 'AI_EXTERNAL';

    let spec: unknown = params.spec;
    let rawPayload: string | undefined;
    if (params.rawInput !== undefined) {
      if (Buffer.byteLength(params.rawInput, 'utf8') > QF_MAX_PAYLOAD_BYTES) {
        return this.rejectEnvelope(mode, origin, 'PAYLOAD_TOO_LARGE', `Payload exceeds ${QF_MAX_PAYLOAD_BYTES} bytes.`);
      }
      try {
        rawPayload = extractJsonPayload(params.rawInput);
        spec = JSON.parse(rawPayload);
      } catch (err) {
        const message = err instanceof QuestionFactoryError ? err.message : 'Input is not valid JSON.';
        return this.rejectEnvelope(mode, origin, 'INVALID_JSON', message);
      }
    }
    if (spec === undefined) {
      return this.rejectEnvelope(mode, origin, 'EMPTY_INPUT', 'No input provided.');
    }

    let cognitiveTrapCodes: string[];
    try {
      cognitiveTrapCodes = await fetchCognitiveTrapCodes(supabase);
    } catch (err) {
      return this.rejectEnvelope(mode, origin, 'LOOKUP_FAILED', err instanceof Error ? err.message : 'Lookup failed.');
    }

    const report = await QuestionValidationService.validateBatch(spec, params.lookups ?? createDbGateLookups(supabase), {
      origin,
      requireContextHash,
      cognitiveTrapCodes,
      rawPayload,
      currentYear: params.currentYear,
      ...(params.passage ? { passageText: params.passage.text } : {}),
    });

    if (mode === 'dry-run') {
      return { mode, status: 'DRY_RUN', report };
    }

    const accepted = report.items.filter((i) => i.passed && i.normalizedItem);
    if (!report.passed || accepted.length === 0) {
      return {
        mode,
        status: 'REJECTED',
        report,
        errorCode: 'NO_ACCEPTED_ITEMS',
        errorMessage: 'No items passed all five gates; nothing was written.',
      };
    }

    const typedSpec = spec as QuestionAuthoringSpec;
    // EXAM-QUESTION-LINK-1: no exam, no write (gate 1 refuses it already; the database refuses it again)
    if (!typedSpec.target.examId) {
      return { mode, status: 'REJECTED', report, errorCode: 'QF_EXAM_REQUIRED', errorMessage: 'Every question needs its exam; nothing was written.' };
    }
    if (params.passage) return this.importPassageSet(params, typedSpec, report);
    const batch = {
      origin,
      contract_version: typedSpec.contractVersion,
      context_hash: origin === 'AI_EXTERNAL' ? typedSpec.contextHash : typedSpec.contextHash || null,
      target_topic_id: typedSpec.target.topicId,
      target_subtopic_id: typedSpec.target.subtopicId ?? null,
      target_exam_id: typedSpec.target.examId,
      submitted_count: report.items.length,
      rejected_count: report.rejectedCount,
      gate_report: this.compactReport(report),
      items: accepted.map((ir) => {
        const pyqExamId = (ir.gates.GATE_4_PROVENANCE.details?.pyqExamId as string | undefined) ?? null;
        const item = ir.normalizedItem as QuestionAuthoringItem;
        return toImportRpcItem(item, pyqExamId, ir.warnings, params.itemMetadata?.[item.clientRef] ?? null);
      }),
    };

    const { data, error } = await supabase.rpc('fn_import_question_drafts', { p_batch: batch, p_actor: actorId });
    if (error || !data?.success) {
      return {
        mode,
        status: 'REJECTED',
        report,
        errorCode: this.extractQfCode(error?.message) || 'IMPORT_FAILED',
        errorMessage: error?.message || 'Import failed; the batch was rolled back.',
      };
    }

    return {
      mode,
      status: 'IMPORTED',
      report,
      batchId: data.batch_id,
      imported: (data.items || []).map((r: { client_ref: string; question_id: string; version_id: string }) => ({
        clientRef: r.client_ref,
        questionId: r.question_id,
        versionId: r.version_id,
      })),
    };
  }

  /**
   * PASSAGE-GROUPS P1: commit ONE set — every item passed, or nothing is written. The passage carries the past paper of the
   * set's first question (its questions inherit it); each question keeps its own authoring record.
   */
  private static async importPassageSet(params: QuestionImportParams, spec: QuestionAuthoringSpec, report: QuestionBatchGateReport): Promise<QuestionImportResult> {
    const { mode, origin, actorId, supabase } = params;
    const passage = params.passage!;
    if (report.items.length !== spec.items.length || report.items.some((i) => !i.passed || !i.normalizedItem)) {
      return { mode, status: 'REJECTED', report, errorCode: 'QF_PASSAGE_SET_SKIPPED', errorMessage: `Set ${passage.key} is skipped: a set imports whole or not at all.` };
    }
    const first = report.items[0];
    const firstItem = first.normalizedItem as QuestionAuthoringItem;
    const pyqExamId = (first.gates.GATE_4_PROVENANCE.details?.pyqExamId as string | undefined) ?? null;
    const set = {
      origin,
      contract_version: spec.contractVersion,
      exam_id: spec.target.examId,
      submitted_count: report.items.length,
      gate_report: this.compactReport(report),
      passage: {
        key: passage.key,
        kind: passage.kind,
        title: passage.title,
        text: passage.text,
        language: firstItem.language,
        pyq: firstItem.pyq
          ? { exam_id: pyqExamId, year: firstItem.pyq.year, shift: firstItem.pyq.shift ?? null, exam_date: firstItem.pyq.examDate ?? null, tier: firstItem.pyq.tier ?? null }
          : null,
      },
      items: report.items.map((ir) => {
        const item = ir.normalizedItem as QuestionAuthoringItem;
        const rpc = toImportRpcItem(item, pyqExamId, ir.warnings, params.itemMetadata?.[item.clientRef] ?? null);
        return { ...rpc, target_topic_id: spec.target.topicId, target_subtopic_id: spec.target.subtopicId ?? null };
      }),
    };
    const { data, error } = await supabase.rpc('fn_import_passage_set', { p_set: set, p_actor: actorId });
    if (error || !data?.success) {
      return {
        mode,
        status: 'REJECTED',
        report,
        errorCode: this.extractQfCode(error?.message) || 'IMPORT_FAILED',
        errorMessage: error?.message || `Set ${passage.key} was not saved; nothing was written.`,
      };
    }
    return {
      mode,
      status: 'IMPORTED',
      report,
      batchId: data.batch_id,
      imported: (data.items || []).map((r: { client_ref: string; question_id: string; version_id: string }) => ({
        clientRef: r.client_ref,
        questionId: r.question_id,
        versionId: r.version_id,
      })),
    };
  }

  /** Persisted per batch: per-item gate outcomes without the sanitized payload copies. */
  static compactReport(report: QuestionBatchGateReport): Record<string, unknown> {
    return {
      passed: report.passed,
      origin: report.origin,
      contextHash: report.contextHash,
      acceptedCount: report.acceptedCount,
      rejectedCount: report.rejectedCount,
      errors: report.errors,
      warnings: report.warnings,
      items: report.items.map((i) => ({
        index: i.index,
        clientRef: i.clientRef,
        passed: i.passed,
        errors: i.errors,
        warnings: i.warnings,
        nearDuplicates: i.nearDuplicates,
        gates: Object.fromEntries(
          Object.entries(i.gates).map(([k, g]) => [k, { passed: g.passed, errors: g.errors, warnings: g.warnings }])
        ),
      })),
    };
  }

  static extractQfCode(message: string | undefined): string | null {
    const m = String(message || '').match(/\b(QF_[A-Z_]+)\b/);
    return m ? m[1] : null;
  }

  private static rejectEnvelope(
    mode: QuestionImportMode,
    origin: QuestionOrigin,
    code: string,
    message: string
  ): QuestionImportResult {
    const empty = { passed: false, errors: [message], warnings: [] };
    const gate = (gateId: string, gateName: string) => ({ gateId, gateName, ...empty });
    return {
      mode,
      status: 'REJECTED',
      errorCode: code,
      errorMessage: message,
      report: {
        passed: false,
        batchGates: {
          GATE_1_SCHEMA: gate('GATE_1_SCHEMA', 'Schema & Structure'),
          GATE_2_SECURITY: { gateId: 'GATE_2_SECURITY', gateName: 'Sanitization & Security', passed: true, errors: [], warnings: [] },
          GATE_3_TAXONOMY: { gateId: 'GATE_3_TAXONOMY', gateName: 'Target Identity & Taxonomy', passed: true, errors: [], warnings: [] },
          GATE_4_PROVENANCE: { gateId: 'GATE_4_PROVENANCE', gateName: 'Provenance', passed: true, errors: [], warnings: [] },
          GATE_5_ANTI_DUPLICATE: { gateId: 'GATE_5_ANTI_DUPLICATE', gateName: 'Anti-Duplicate', passed: true, errors: [], warnings: [] },
        },
        items: [],
        acceptedCount: 0,
        rejectedCount: 0,
        errors: [`[BATCH GATE_1_SCHEMA] ${message}`],
        warnings: [],
        contextHash: null,
        origin,
      } as QuestionBatchGateReport,
    };
  }
}
