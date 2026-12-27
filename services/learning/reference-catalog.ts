/**
 * COURAGE LIBRARY — CONTENT STUDIO REFERENCE CATALOGS (GAP2-2b, backlog Q5)
 *
 * Real catalog clients for the controlled content compiler:
 * - Questions: question_versions joined to questions; servable only when the version is current,
 *   lifecycle_status = 'PUBLISHED' and the question is 'published', AND (LESSON-EMBED-SERVABLE, owner 27 Dec 2026)
 *   the version is not part of a passage set (passage_version_id IS NULL: a set question shows only with its passage)
 *   and the question is not time_sensitive (it may go out of date) — the same two exclusions as
 *   fn_qf_version_is_servable. Status PASSAGE_SET / TIME_SENSITIVE names the reason.
 * - Assets: learning_assets rows with status 'PUBLISHED' in the private learning-artifacts bucket
 *   whose storage object exists.
 * Callers pass the server-side Supabase client they already use (Content Studio: service role,
 * after the canonical admin guard).
 */

import type { QuestionBankClient } from '@/services/question-reference.service';
import type { AppSupabaseClient } from '@/lib/supabase/types';
import type { AssetCatalogClient } from '@/services/asset-reference.service';
import type { IStorageProvider } from '@/services/storage/storage-provider.interface';
import { LEARNING_ARTIFACT_BUCKET } from '@/services/storage/learning-artifact-storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createQuestionBankClient(supabase: AppSupabaseClient): QuestionBankClient {
  return {
    async fetchQuestionVersion(id: string) {
      if (!UUID_RE.test(id)) return null;
      const { data, error } = await supabase
        .from('question_versions')
        .select('id, question_id, version_number, question_text, options_type, lifecycle_status, is_current, passage_version_id, questions!inner(status, time_sensitive)')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const q = Array.isArray(data.questions) ? data.questions[0] : data.questions;
      const inPassageSet = data.passage_version_id != null;
      const timeSensitive = q?.time_sensitive === true;
      const status = !data.is_current
        ? 'NOT_CURRENT'
        : q?.status !== 'published'
          ? `QUESTION_${String(q?.status || 'unknown').toUpperCase()}`
          : data.lifecycle_status !== 'PUBLISHED'
            ? data.lifecycle_status
            : inPassageSet
              ? 'PASSAGE_SET'
              : timeSensitive
                ? 'TIME_SENSITIVE'
                : 'PUBLISHED';
      return {
        id: data.id,
        question_id: data.question_id,
        version_number: data.version_number,
        question_text: data.question_text,
        question_type: data.options_type,
        status,
      };
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createAssetCatalogClient(supabase: AppSupabaseClient, storage: IStorageProvider): AssetCatalogClient {
  return {
    async fetchAsset(id: string) {
      if (!UUID_RE.test(id)) return null;
      const { data, error } = await supabase
        .from('learning_assets')
        .select('id, status, storage_bucket, storage_key, mime_type, alt_text, caption, original_filename, width, height, aspect_ratio')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      let status: string = data.status;
      if (status === 'PUBLISHED') {
        if (data.storage_bucket !== LEARNING_ARTIFACT_BUCKET || !data.storage_key) status = 'NOT_IN_PRIVATE_BUCKET';
        else if (!(await storage.exists(LEARNING_ARTIFACT_BUCKET, data.storage_key))) status = 'STORAGE_OBJECT_MISSING';
      }
      return {
        id: data.id,
        status,
        storage_key: data.storage_key,
        mime_type: data.mime_type,
        alt_text: data.alt_text ?? null,
        caption: data.caption ?? null,
        original_filename: data.original_filename ?? null,
        width: data.width ?? null,
        height: data.height ?? null,
        aspect_ratio: data.aspect_ratio != null ? Number(data.aspect_ratio) : null,
      };
    },
  };
}

/** Both clients for one compile/publish call. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createReferenceCatalogs(supabase: AppSupabaseClient, storage: IStorageProvider) {
  return { questionBankClient: createQuestionBankClient(supabase), assetCatalogClient: createAssetCatalogClient(supabase, storage) };
}
