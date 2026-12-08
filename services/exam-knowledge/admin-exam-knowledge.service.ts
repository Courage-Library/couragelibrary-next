/**
 * COURAGE LIBRARY — ADMIN EXAM KNOWLEDGE SERVICE
 * Phase 3H.4: Admin Exam Knowledge Studio & Lifecycle Control Plane
 * 
 * Authoritative orchestration service for:
 * 1. Live KPI aggregation (Zero hardcoded numbers)
 * 2. Exam and Cycle workspace resolution
 * 3. Dynamic Knowledge Module Matrix driven by ExamModuleRegistry
 * 4. Draft list and Document Detail inspection
 * 5. Human Academic Review state transitions (AI_GENERATED -> IN_REVIEW -> APPROVED -> COMPILED -> PUBLISHED)
 * 6. MDX Compilation with MdxSecurityScanner & cryptographic artifact hashing
 * 7. Server-authoritative publishing with published-pointer consistency & immutability locks
 * 8. Revision branching (v1 -> v2) protecting immutable published versions
 * 9. Source & Claim verification and conflict management
 */

import crypto from 'crypto';
import { createAdminServerSupabaseClient } from '@/lib/supabase/server';
import { ExamKnowledgeService } from '@/services/exam-knowledge.service';
import { ExamModuleRegistry } from './exam-module-registry';
import { MdxSecurityScanner } from '@/services/mdx-security-scanner';
import { ExamKnowledgeDiffService } from './exam-knowledge-diff.service';
import {
  sanitizeObjectCitationArtifacts,
  detectAiCitationArtifacts,
} from '@/services/ai/ai-citation-sanitizer';
import {
  ExamKnowledgeDocumentSpec,
  ExamModuleKey,
  ExamDocReviewStatus,
  ExamSourceVerificationStatus,
  ExamClaimVerificationStatus,
  ExamAuthorType,
  ExamModuleDefinition,
  ModuleApplicabilityStatus,
  ExamDocVersionHistoryItem,
  ExamDocDiffResult,
} from '@/types/exam-knowledge';
import type { AppSupabaseClient } from '@/lib/supabase/types';

/**
 * TYPES-REGEN (2026-12-03): narrows a stored structured_payload (Json) to the document spec with NO cast. Same rule the
 * compile step always applied (`!payload || !payload.contentSections` → "invalid or missing"): true only for a non-null,
 * non-array object whose contentSections is truthy. A JSON primitive or array never has contentSections, so every value
 * that failed before fails now and every value that passed before passes now.
 */
function hasContentSections(v: unknown): v is ExamKnowledgeDocumentSpec {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'contentSections' in v && Boolean(v.contentSections);
}

export interface AdminExamKnowledgeKPIs {
  totalExams: number;
  activeExams: number;
  activeCycles: number;
  totalDocuments: number;
  draftsAwaitingReview: number;
  publishedDocuments: number;
  unverifiedSources: number;
  claimsRequiringReview: number;
}

export interface ExamWorkspaceModuleStatus {
  moduleKey: ExamModuleKey;
  title: string;
  category: string;
  isCycleSpecific: boolean;
  requiresOfficialSources: boolean;
  applicability: ModuleApplicabilityStatus;
  status: 'NOT_STARTED' | 'PROMPT_READY' | 'AI_RESPONSE_PENDING' | 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'COMPILED' | 'PUBLISHED' | 'BLOCKED';
  documentId?: string;
  versionId?: string;
  versionNumber?: number;
  reviewStatus?: ExamDocReviewStatus;
  isPublished?: boolean;
  lastUpdated?: string;
}

export interface ExamWorkspaceData {
  exam: {
    id: string;
    name: string;
    slug: string;
    conductingOrgName: string;
    isActive: boolean;
    officialWebsiteUrl?: string | null;
  };
  cycle?: {
    id: string;
    year: number;
    notificationDate?: string | null;
    examStartDate?: string | null;
    isActive: boolean;
  } | null;
  modules: ExamWorkspaceModuleStatus[];
}

export class AdminExamKnowledgeService {
  /**
   * 1. Get Live Dashboard KPIs
   * Queries real database counts without hardcoded defaults.
   */
  static async getDashboardKPIs(supabaseClient?: AppSupabaseClient): Promise<AdminExamKnowledgeKPIs> {
    const supabase = supabaseClient || createAdminServerSupabaseClient();

    const [
      examsRes,
      activeExamsRes,
      activeCyclesRes,
      docsRes,
      draftsRes,
      publishedRes,
      unverifiedSrcsRes,
      claimsRes,
    ] = await Promise.all([
      supabase.from('exams').select('id', { count: 'exact', head: true }),
      supabase.from('exams').select('id', { count: 'exact', head: true }).eq('is_active', true),
      supabase.from('exam_cycles').select('id', { count: 'exact', head: true }),
      supabase.from('exam_knowledge_documents').select('id', { count: 'exact', head: true }),
      supabase.from('exam_doc_versions').select('id', { count: 'exact', head: true }).eq('is_published', false),
      supabase.from('exam_doc_versions').select('id', { count: 'exact', head: true }).eq('is_published', true),
      supabase.from('exam_sources').select('id', { count: 'exact', head: true }).eq('verification_status', 'PENDING_VERIFICATION'),
      supabase.from('exam_claims').select('id', { count: 'exact', head: true }).in('verification_status', ['UNVERIFIED', 'DISPUTED']),
    ]);

    return {
      totalExams: examsRes.count || 0,
      activeExams: activeExamsRes.count || 0,
      activeCycles: activeCyclesRes.count || 0,
      totalDocuments: docsRes.count || 0,
      draftsAwaitingReview: draftsRes.count || 0,
      publishedDocuments: publishedRes.count || 0,
      unverifiedSources: unverifiedSrcsRes.count || 0,
      claimsRequiringReview: claimsRes.count || 0,
    };
  }

  /**
   * 2. Get Exams and Cycles for selection
   */
  static async getExamsAndCycles(supabaseClient?: AppSupabaseClient): Promise<{
    exams: Array<{
      id: string;
      name: string;
      slug: string;
      is_active: boolean;
      conducting_org?: { name: string; code: string; official_portal_url?: string };
      cycles: Array<{ id: string; year: number; is_active: boolean; notification_date?: string }>;
    }>;
  }> {
    const supabase = supabaseClient || createAdminServerSupabaseClient();

    const { data: exams, error } = await supabase
      .from('exams')
      .select('*, conducting_org:conducting_orgs(*), exam_cycles(*)')
      .order('created_at', { ascending: true });

    if (error || !exams) {
      return { exams: [] };
    }

    const formatted = exams.map((e: any) => {
      const org = e.conducting_org;
      const cycles = e.exam_cycles || [];
      return {
        id: e.id,
        name: e.title || e.name || 'Exam',
        slug: e.slug,
        is_active: Boolean(e.is_active),
        conducting_org: org
          ? {
              name: org.name || org.title || 'Government Body',
              code: org.code || '',
              official_portal_url: org.official_portal_url || org.official_website || undefined,
            }
          : undefined,
        cycles: cycles
          .map((c: any) => ({
            id: c.id,
            year: c.cycle_year || c.year,
            is_active: true,
            notification_date: c.notification_date,
          }))
          .sort((a: any, b: any) => b.year - a.year),
      };
    });

    formatted.sort((a: any, b: any) => a.name.localeCompare(b.name));

    return { exams: formatted };
  }

  /**
   * 3. Get Exam Workspace data dynamically driven by ExamModuleRegistry
   */
  static async getExamWorkspace(
    examId: string,
    cycleId?: string | null,
    supabaseClient?: AppSupabaseClient
  ): Promise<ExamWorkspaceData | null> {
    const supabase = supabaseClient || createAdminServerSupabaseClient();

    const { data: exam, error: examErr } = await supabase
      .from('exams')
      .select('*, conducting_org:conducting_orgs(*)')
      .eq('id', examId)
      .maybeSingle();

    if (!exam) return null;

    let cycleData: any = null;
    if (cycleId) {
      const { data: cycle } = await supabase
        .from('exam_cycles')
        .select('*')
        .eq('id', cycleId)
        .eq('exam_id', examId)
        .maybeSingle();
      if (cycle) {
        cycleData = {
          ...cycle,
          year: cycle.cycle_year,
          isActive: true,
        };
      }
    }

    const org = exam.conducting_org;
    const orgName = org?.name || 'Government Body';
    const orgWebsiteUrl = org?.official_website || null;

    // Fetch verified sources count
    const { count: verifiedSourcesCount } = await supabase
      .from('exam_sources')
      .select('id', { count: 'exact', head: true })
      .eq('exam_id', examId)
      .eq('verification_status', 'SOURCE_VERIFIED');

    // Fetch existing documents for this exam
    let docQuery = supabase
      .from('exam_knowledge_documents')
      .select(`
        id,
        module_key,
        exam_cycle_id,
        status,
        updated_at,
        current_published_version_id,
        exam_doc_versions!document_id (
          id,
          version_number,
          review_status,
          is_published,
          compiled_mdx,
          updated_at
        )
      `)
      .eq('exam_id', examId);

    const { data: existingDocs } = await docQuery;

    const allModules = ExamModuleRegistry.getAllModuleDefinitions();

    const modules: ExamWorkspaceModuleStatus[] = allModules.map((m: ExamModuleDefinition) => {
      const applicabilityReport = ExamModuleRegistry.evaluateApplicability(
        { id: exam.id, title: exam.title || 'Exam', isActive: exam.is_active },
        cycleData ? { id: cycleData.id, cycleYear: cycleData.year } : null,
        m.key,
        verifiedSourcesCount || 0,
        0
      );
      const applicability = applicabilityReport.status;

      // Find matching document
      const doc = (existingDocs || []).find((d: any) => {
        if (d.module_key !== m.key) return false;
        if (cycleId) {
          return d.exam_cycle_id === cycleId || d.exam_cycle_id === null;
        }
        return true;
      });

      let status: ExamWorkspaceModuleStatus['status'] = 'NOT_STARTED';
      let docId: string | undefined;
      let verId: string | undefined;
      let verNum: number | undefined;
      let reviewStatus: ExamDocReviewStatus | undefined;
      let isPublished = false;
      let lastUpdated: string | undefined;

      if (applicability === 'NOT_APPLICABLE' || applicability === 'REQUIRES_CYCLE') {
        status = 'BLOCKED';
      } else if (doc) {
        docId = doc.id;
        lastUpdated = doc.updated_at;
        const versions = (doc.exam_doc_versions || []).sort(
          (a: any, b: any) => b.version_number - a.version_number
        );
        const latestVer = versions[0];
        if (latestVer) {
          verId = latestVer.id;
          verNum = latestVer.version_number;
          reviewStatus = latestVer.review_status as ExamDocReviewStatus;
          isPublished = Boolean(doc.current_published_version_id || doc.status === 'PUBLISHED' || latestVer.is_published);
          lastUpdated = latestVer.updated_at;

          if (latestVer.is_published) {
            status = 'PUBLISHED';
          } else if (latestVer.review_status === 'APPROVED' && latestVer.compiled_mdx) {
            status = 'COMPILED';
          } else if (latestVer.review_status === 'APPROVED') {
            status = 'APPROVED';
          } else if (latestVer.review_status === 'IN_REVIEW') {
            status = 'IN_REVIEW';
          } else if (latestVer.review_status === 'AI_GENERATED') {
            status = 'AI_RESPONSE_PENDING';
          } else {
            status = 'DRAFT';
          }
        } else {
          status = 'DRAFT';
        }
      } else {
        status = applicability === 'APPLICABLE' ? 'PROMPT_READY' : 'NOT_STARTED';
      }

      return {
        moduleKey: m.key,
        title: m.displayName,
        category: m.isCycleSpecific ? 'CYCLE_SPECIFIC' : 'CORE_OVERVIEW',
        isCycleSpecific: m.isCycleSpecific,
        requiresOfficialSources: m.requiresSources,
        applicability,
        status,
        documentId: docId,
        versionId: verId,
        versionNumber: verNum,
        reviewStatus,
        isPublished,
        lastUpdated,
      };
    });

    return {
      exam: {
        id: exam.id,
        name: exam.title,
        slug: exam.slug,
        conductingOrgName: orgName || 'Government Body',
        isActive: Boolean(exam.is_active),
        officialWebsiteUrl: orgWebsiteUrl,
      },
      cycle: cycleData
        ? {
            id: cycleData.id,
            year: cycleData.year,
            notificationDate: cycleData.notification_date,
            examStartDate: cycleData.exam_start_date,
            isActive: cycleData.is_active,
          }
        : null,
      modules,
    };
  }

  /**
   * 4. Get Drafts List
   *
   * OPS-LEAN-1 B4: the list never selects the whole `structured_payload` (it can be large and
   * was fetched for every draft row). Only the two JSON paths the list shows are selected
   * (`->` keeps the JSON type, so the mapped values are identical). The full payload is loaded
   * per draft by getDocumentDetail, behind the same guardAdminAction check in the action.
   */
  static async getDraftsList(
    filters?: { examId?: string; reviewStatus?: ExamDocReviewStatus },
    supabaseClient?: AppSupabaseClient
  ): Promise<any[]> {
    const supabase = supabaseClient || createAdminServerSupabaseClient();

    let query = supabase
      .from('exam_doc_versions')
      .select(`
        id,
        document_id,
        version_number,
        schema_version,
        author_type,
        review_status,
        is_published,
        source_spec_hash,
        sp_context_hash:structured_payload->contextHash,
        sp_metadata_title:structured_payload->metadata->title,
        created_at,
        updated_at,
        reviewed_at,
        review_feedback,
        exam_knowledge_documents:exam_knowledge_documents!document_id (
          id,
          module_key,
          canonical_slug,
          exam_id,
          exam_cycle_id,
          exams (
            id,
            title,
            slug
          ),
          exam_cycles (
            id,
            cycle_year
          )
        )
      `)
      .order('created_at', { ascending: false });

    if (filters?.reviewStatus) {
      query = query.eq('review_status', filters.reviewStatus);
    } else {
      query = query.eq('is_published', false);
    }

    const { data: versions, error } = await query;
    if (error || !versions) return [];

    let result = versions;
    if (filters?.examId) {
      result = result.filter(
        (v: any) => v.exam_knowledge_documents?.exam_id === filters.examId
      );
    }

    return result.map((v: any) => ({
      id: v.id,
      documentId: v.document_id,
      versionNumber: v.version_number,
      schemaVersion: v.schema_version,
      authorType: v.author_type,
      reviewStatus: v.review_status,
      isPublished: v.is_published,
      createdAt: v.created_at,
      updatedAt: v.updated_at,
      reviewedAt: v.reviewed_at,
      reviewFeedback: v.review_feedback,
      contextHash: v.sp_context_hash || '',
      specHash: v.source_spec_hash,
      document: {
        id: v.exam_knowledge_documents?.id,
        moduleKey: v.exam_knowledge_documents?.module_key,
        title: v.sp_metadata_title || `${v.exam_knowledge_documents?.module_key} - ${v.exam_knowledge_documents?.exams?.title || ''}`,
        slug: v.exam_knowledge_documents?.canonical_slug,
        canonicalSlug: v.exam_knowledge_documents?.canonical_slug,
        examName: v.exam_knowledge_documents?.exams?.title || 'Unknown Exam',
        examSlug: v.exam_knowledge_documents?.exams?.slug || '',
        cycleYear: v.exam_knowledge_documents?.exam_cycles?.cycle_year,
      },
    }));
  }

  /**
   * 5. Get Document Version Detail
   */
  static async getDocumentDetail(
    versionId: string,
    supabaseClient?: AppSupabaseClient
  ): Promise<any | null> {
    const supabase = supabaseClient || createAdminServerSupabaseClient();

    const { data: version, error } = await supabase
      .from('exam_doc_versions')
      .select(`
        *,
        exam_knowledge_documents:exam_knowledge_documents!document_id (
          id,
          module_key,
          canonical_slug,
          exam_id,
          exam_cycle_id,
          current_published_version_id,
          status,
          language,
          exams (
            id,
            title,
            slug,
            conducting_orgs (name, slug)
          ),
          exam_cycles (
            id,
            cycle_year
          )
        )
      `)
      .eq('id', versionId)
      .single();

    if (error || !version) return null;

    const examId = version.exam_knowledge_documents?.exam_id;

    // Fetch related sources, claims, and complete version history for this document
    const [sourcesRes, claimsRes, versionsRes] = await Promise.all([
      supabase.from('exam_sources').select('*').eq('exam_id', examId),
      // GAP2-4b: exam_claims has no module_key; the module is the claim's document (doc_version → document).
      supabase
        .from('exam_claims')
        .select('*, doc_version:exam_doc_versions!inner(document:exam_knowledge_documents!exam_doc_versions_document_id_fkey!inner(module_key))')
        .eq('exam_id', examId ?? '')
        .eq('doc_version.document.module_key', version.exam_knowledge_documents?.module_key ?? ''),
      supabase
        .from('exam_doc_versions')
        .select(`
          id,
          document_id,
          version_number,
          schema_version,
          author_type,
          review_status,
          is_published,
          approved_by_user_id,
          reviewed_at,
          review_feedback,
          published_at,
          source_spec_hash,
          compiled_artifact_hash,
          compiled_mdx,
          created_at,
          updated_at
        `)
        .eq('document_id', version.document_id)
        .order('version_number', { ascending: false }),
    ]);

    const doc = version.exam_knowledge_documents;
    const versionHistory: ExamDocVersionHistoryItem[] = (versionsRes.data || []).map((v: any) => {
      const isCurrentPublished = v.id === doc?.current_published_version_id;
      let presentationStatus: ExamDocVersionHistoryItem['presentationStatus'] = v.review_status;
      if (isCurrentPublished) {
        presentationStatus = 'PUBLISHED (CURRENT)';
      } else if (v.review_status === 'PUBLISHED' || v.is_published) {
        presentationStatus = 'SUPERSEDED';
      } else if (v.review_status === 'APPROVED' && v.compiled_mdx) {
        presentationStatus = 'COMPILED';
      }
      return {
        id: v.id,
        documentId: v.document_id,
        versionNumber: v.version_number,
        schemaVersion: v.schema_version,
        authorType: v.author_type,
        reviewStatus: v.review_status,
        isPublished: Boolean(v.is_published),
        isCurrentPublished,
        presentationStatus,
        approvedByUserId: v.approved_by_user_id || null,
        reviewedAt: v.reviewed_at || null,
        reviewFeedback: v.review_feedback || null,
        publishedAt: v.published_at || null,
        sourceSpecHash: v.source_spec_hash || null,
        compiledArtifactHash: v.compiled_artifact_hash || null,
        hasCompiledMdx: Boolean(v.compiled_mdx),
        createdAt: v.created_at,
        updatedAt: v.updated_at,
      };
    });

    return {
      version,
      document: version.exam_knowledge_documents,
      sources: sourcesRes.data || [],
      claims: claimsRes.data || [],
      versionHistory,
    };
  }

  /**
   * 5b. Get Document Version History (Pure Read-Only)
   */
  static async getDocumentVersionHistory(
    documentId: string,
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; versions?: ExamDocVersionHistoryItem[]; versionHistory?: ExamDocVersionHistoryItem[]; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: doc, error: docErr } = await supabase
      .from('exam_knowledge_documents')
      .select('id, current_published_version_id, module_key')
      .eq('id', documentId)
      .single();

    if (docErr || !doc) {
      return { success: false, error: 'Document not found.' };
    }

    const { data: versions, error: verErr } = await supabase
      .from('exam_doc_versions')
      .select(`
        id,
        document_id,
        version_number,
        schema_version,
        author_type,
        review_status,
        is_published,
        approved_by_user_id,
        reviewed_at,
        review_feedback,
        published_at,
        source_spec_hash,
        compiled_artifact_hash,
        compiled_mdx,
        created_at,
        updated_at
      `)
      .eq('document_id', documentId)
      .order('version_number', { ascending: false });

    if (verErr) {
      return { success: false, error: verErr.message };
    }

    const versionHistory: ExamDocVersionHistoryItem[] = (versions || []).map((v: any) => {
      const isCurrentPublished = v.id === doc.current_published_version_id;
      let presentationStatus: ExamDocVersionHistoryItem['presentationStatus'] = v.review_status;
      if (isCurrentPublished) {
        presentationStatus = 'PUBLISHED (CURRENT)';
      } else if (v.review_status === 'PUBLISHED' || v.is_published) {
        presentationStatus = 'SUPERSEDED';
      } else if (v.review_status === 'APPROVED' && v.compiled_mdx) {
        presentationStatus = 'COMPILED';
      }
      return {
        id: v.id,
        documentId: v.document_id,
        versionNumber: v.version_number,
        schemaVersion: v.schema_version,
        authorType: v.author_type,
        reviewStatus: v.review_status,
        isPublished: Boolean(v.is_published),
        isCurrentPublished,
        presentationStatus,
        approvedByUserId: v.approved_by_user_id || null,
        reviewedAt: v.reviewed_at || null,
        reviewFeedback: v.review_feedback || null,
        publishedAt: v.published_at || null,
        sourceSpecHash: v.source_spec_hash || null,
        compiledArtifactHash: v.compiled_artifact_hash || null,
        hasCompiledMdx: Boolean(v.compiled_mdx),
        createdAt: v.created_at,
        updatedAt: v.updated_at,
      };
    });

    return { success: true, versions: versionHistory, versionHistory };
  }

  /**
   * 5c. Compare Two Document Versions Structurally (Pure Read-Only)
   */
  static async compareDocVersions(
    params: {
      versionIdA: string;
      versionIdB: string;
    },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; diff?: ExamDocDiffResult; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    if (!params.versionIdA || !params.versionIdB) {
      return { success: false, error: 'Both versionIdA and versionIdB are required.' };
    }

    if (params.versionIdA === params.versionIdB) {
      const { data: ver, error: verErr } = await supabase
        .from('exam_doc_versions')
        .select('*')
        .eq('id', params.versionIdA)
        .single();
      if (verErr || !ver) {
        return { success: false, error: `Version (${params.versionIdA}) not found.` };
      }
      const diff = ExamKnowledgeDiffService.compareVersions(ver, ver);
      return { success: true, diff };
    }

    const [verARes, verBRes] = await Promise.all([
      supabase.from('exam_doc_versions').select('*').eq('id', params.versionIdA).single(),
      supabase.from('exam_doc_versions').select('*').eq('id', params.versionIdB).single(),
    ]);

    if (verARes.error || !verARes.data) {
      return { success: false, error: `Base version (${params.versionIdA}) not found.` };
    }
    if (verBRes.error || !verBRes.data) {
      return { success: false, error: `Target version (${params.versionIdB}) not found.` };
    }

    const diff = ExamKnowledgeDiffService.compareVersions(verARes.data, verBRes.data);
    return { success: true, diff };
  }

  /**
   * 6. Update Version Review Status (AI_GENERATED -> IN_REVIEW -> APPROVED / REJECTED)
   */
  static async updateDocVersionReviewStatus(
    params: {
      versionId: string;
      newStatus: ExamDocReviewStatus;
      feedback?: string;
      userId?: string;
    },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: ver, error: fetchErr } = await supabase
      .from('exam_doc_versions')
      .select('id, version_number, review_status, is_published')
      .eq('id', params.versionId)
      .single();

    if (fetchErr || !ver) {
      return { success: false, error: 'Version not found.' };
    }

    try {
      ExamKnowledgeService.assertMutable(ver);
    } catch (e: any) {
      return { success: false, error: e.message };
    }

    const updates: any = {
      review_status: params.newStatus,
      review_feedback: params.feedback || null,
      reviewed_at: new Date().toISOString(),
      approved_by_user_id: params.newStatus === 'APPROVED' ? params.userId || null : null,
      updated_at: new Date().toISOString(),
    };

    // If returning to draft or rejected, invalidate any compiled artifacts
    if (params.newStatus === 'DRAFT' || params.newStatus === 'REJECTED') {
      updates.compiled_mdx = null;
      updates.compiled_artifact_hash = null;
    }

    const { error: updateErr } = await supabase
      .from('exam_doc_versions')
      .update(updates)
      .eq('id', params.versionId);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    return { success: true };
  }

  /**
   * 6b. Request Changes on Version (IN_REVIEW -> DRAFT)
   * Server-authoritative transition returning an in-review version to DRAFT status
   * with mandatory reviewer feedback and automatic compilation cache invalidation.
   * Version number remains unchanged.
   */
  static async requestChangesExamDocVersion(
    params: {
      versionId: string;
      feedback: string;
      userId?: string;
    },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; versionNumber?: number; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: ver, error: fetchErr } = await supabase
      .from('exam_doc_versions')
      .select('id, version_number, review_status, is_published')
      .eq('id', params.versionId)
      .single();

    if (fetchErr || !ver) {
      return { success: false, error: 'Version not found.' };
    }

    try {
      ExamKnowledgeService.assertMutable(ver);
    } catch (e: any) {
      return { success: false, error: e.message };
    }

    if (ver.is_published || ver.review_status === 'PUBLISHED') {
      return { success: false, error: 'Cannot request changes on a published version.' };
    }

    if (ver.review_status !== 'IN_REVIEW') {
      return {
        success: false,
        error: `Cannot request changes on version in ${ver.review_status} status. Version must be IN_REVIEW.`,
      };
    }

    if (!params.feedback || !params.feedback.trim()) {
      return { success: false, error: 'Reviewer feedback is required when requesting changes.' };
    }

    const nowIso = new Date().toISOString();
    const updates: any = {
      review_status: 'DRAFT',
      review_feedback: params.feedback.trim(),
      reviewed_at: nowIso,
      approved_by_user_id: null,
      compiled_mdx: null, // Stale compiled artifact MUST be invalidated
      compiled_artifact_hash: null,
      updated_at: nowIso,
    };

    const { error: updateErr } = await supabase
      .from('exam_doc_versions')
      .update(updates)
      .eq('id', params.versionId);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    return { success: true, versionNumber: ver.version_number };
  }

  /**
   * 7. Compile Exam Knowledge Document Version into MDX
   */
  static async compileExamDocVersion(
    versionId: string,
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; compiledMdx?: string; artifactHash?: string; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: ver, error: fetchErr } = await supabase
      .from('exam_doc_versions')
      .select('*, exam_knowledge_documents:exam_knowledge_documents!document_id(*)')
      .eq('id', versionId)
      .single();

    if (fetchErr || !ver) {
      return { success: false, error: 'Version not found.' };
    }

    try {
      ExamKnowledgeService.assertMutable(ver);
    } catch (e: any) {
      return { success: false, error: e.message };
    }

    const rawPayload = ver.structured_payload;
    if (!hasContentSections(rawPayload)) {
      return { success: false, error: 'Version has invalid or missing structured payload.' };
    }

    // Sanitize payload before compilation to guarantee zero citation artifacts
    const payload = sanitizeObjectCitationArtifacts(rawPayload);

    // Assemble MDX
    const mdxParts: string[] = [];
    mdxParts.push(`# ${payload.metadata?.title || 'Exam Knowledge Guide'}\n`);
    if (payload.metadata?.description) {
      mdxParts.push(`> ${payload.metadata.description}\n`);
    }

    for (const sec of payload.contentSections || []) {
      mdxParts.push(`\n## ${sec.heading}\n`);
      if (sec.bodyMarkdown) {
        mdxParts.push(`${sec.bodyMarkdown}\n`);
      }
      if (sec.calloutNotes && sec.calloutNotes.length > 0) {
        for (const note of sec.calloutNotes) {
          mdxParts.push(`\n> **${note.variant}: ${note.title}**\n> ${note.body}\n`);
        }
        mdxParts.push('');
      }
    }

    if (Array.isArray(payload.faqs) && payload.faqs.length > 0) {
      mdxParts.push('\n## Frequently Asked Questions\n');
      for (const faq of payload.faqs) {
        mdxParts.push(`### ${faq.question}\n${faq.answer}\n`);
      }
    }

    if (Array.isArray(payload.officialSources) && payload.officialSources.length > 0) {
      mdxParts.push('\n## Official Sources & Evidence\n');
      for (const src of payload.officialSources) {
        mdxParts.push(`- [${src.title}](${src.url}) (${src.issuingAuthority})`);
      }
      mdxParts.push('');
    }

    const compiledMdx = mdxParts.join('\n');

    // Run security scan
    const securityCheck = MdxSecurityScanner.scan(compiledMdx);
    if (!securityCheck.isSafe) {
      return {
        success: false,
        error: `Security scan failed on compiled MDX: ${securityCheck.errors.map((v: any) => v.message).join(', ')}`,
      };
    }

    // Verify zero unresolved AI citation artifacts in compiled MDX
    const detectedArtifacts = detectAiCitationArtifacts(compiledMdx);
    if (detectedArtifacts.length > 0) {
      return {
        success: false,
        error: `Compilation rejected: Unresolved external AI citation artifact "${detectedArtifacts[0].token}" detected in compiled MDX.`,
      };
    }

    // Compute cryptographic hash
    const artifactHash = crypto.createHash('sha256').update(compiledMdx).digest('hex');

    // Update version record
    const { error: updateErr } = await supabase
      .from('exam_doc_versions')
      .update({
        compiled_mdx: compiledMdx,
        compiled_artifact_hash: artifactHash,
        updated_at: new Date().toISOString(),
      })
      .eq('id', versionId);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    return { success: true, compiledMdx, artifactHash };
  }

  /**
   * 8. Publish Exam Knowledge Document Version
   * Server-authoritative: validates compilation and sets immutability lock.
   */
  static async publishExamDocVersion(
    params: { versionId: string; userId?: string },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; examSlug?: string; moduleSlug?: string; cycleYear?: number; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: ver, error: fetchErr } = await supabase
      .from('exam_doc_versions')
      .select('*, exam_knowledge_documents:exam_knowledge_documents!document_id(*, exams(slug), exam_cycles(cycle_year))')
      .eq('id', params.versionId)
      .single();

    if (fetchErr || !ver) {
      return { success: false, error: 'Version not found.' };
    }

    if (ver.review_status !== 'APPROVED' && ver.review_status !== 'PUBLISHED') {
      return {
        success: false,
        error: `Cannot publish document in '${ver.review_status}' status. Document must be APPROVED.`,
      };
    }

    if (!ver.compiled_mdx) {
      return {
        success: false,
        error: 'Cannot publish uncompiled document. Run compilation first.',
      };
    }

    const documentId = ver.document_id;
    const nowIso = new Date().toISOString();

    // 1. Lock Version as PUBLISHED
    const { error: verErr } = await supabase
      .from('exam_doc_versions')
      .update({
        is_published: true,
        review_status: 'PUBLISHED',
        published_at: nowIso,
        approved_by_user_id: params.userId || ver.approved_by_user_id,
        updated_at: nowIso,
      })
      .eq('id', params.versionId);

    if (verErr) {
      return { success: false, error: verErr.message };
    }

    // 2. Update Parent Document pointer
    const { error: docErr } = await supabase
      .from('exam_knowledge_documents')
      .update({
        status: 'PUBLISHED',
        current_published_version_id: params.versionId,
        updated_at: nowIso,
      })
      .eq('id', documentId);

    if (docErr) {
      return { success: false, error: docErr.message };
    }

    const doc = ver.exam_knowledge_documents as any;
    const examSlug = doc?.exams?.slug;
    const moduleKey = doc?.module_key;
    const moduleSlug = moduleKey ? ExamModuleRegistry.getModuleSlug(moduleKey) : undefined;
    const cycleYear = doc?.exam_cycles?.cycle_year;

    return { success: true, examSlug, moduleSlug, cycleYear };
  }

  /**
   * 9. Create Revision Draft (v1 -> v2)
   * Clones base version's payload without altering published v1.
   */
  static async createRevisionDraft(
    params: { documentId: string; baseVersionId: string; userId?: string },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; newVersionId?: string; versionNumber?: number; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: baseVer, error: baseErr } = await supabase
      .from('exam_doc_versions')
      .select('*')
      .eq('id', params.baseVersionId)
      .eq('document_id', params.documentId)
      .single();

    if (baseErr || !baseVer) {
      return { success: false, error: 'Base version not found.' };
    }

    // Fetch highest version number
    const { data: existingVersions } = await supabase
      .from('exam_doc_versions')
      .select('version_number')
      .eq('document_id', params.documentId)
      .order('version_number', { ascending: false });

    const maxVer = existingVersions?.[0]?.version_number || baseVer.version_number || 1;
    const newVerNum = maxVer + 1;

    const { data: newVer, error: insertErr } = await supabase
      .from('exam_doc_versions')
      .insert({
        document_id: params.documentId,
        version_number: newVerNum,
        schema_version: '1.0.0',
        author_type: 'HUMAN' as ExamAuthorType,
        review_status: 'DRAFT' as ExamDocReviewStatus,
        is_published: false,
        source_spec_hash: baseVer.source_spec_hash,
        structured_payload: baseVer.structured_payload,
      })
      .select('id, version_number')
      .single();

    if (insertErr || !newVer) {
      return { success: false, error: insertErr?.message || 'Failed to create revision draft.' };
    }

    return {
      success: true,
      newVersionId: newVer.id,
      versionNumber: newVer.version_number,
    };
  }

  /**
   * 10. Verify or Reject Source
   */
  static async updateSourceVerification(
    params: {
      sourceId: string;
      status: ExamSourceVerificationStatus;
      notes?: string;
      userId?: string;
    },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { error } = await supabase
      .from('exam_sources')
      .update({
        verification_status: params.status,
        verified_by_user_id: params.userId || null,
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.sourceId);

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  }

  /**
   * 11. Verify or Dispute Claim
   * Factual claim values are protected: cannot silently overwrite without audit trail.
   */
  static async updateClaimVerification(
    params: {
      claimId: string;
      status: ExamClaimVerificationStatus;
      userId?: string;
    },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { error } = await supabase
      .from('exam_claims')
      .update({
        // GAP2-4b: exam_claims has no verified_by_user_id / verified_at columns (the update failed with them).
        verification_status: params.status,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.claimId);

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true };
  }

  /**
   * 12. Discard Unpublished Draft Version
   * Safely removes an unpublished draft version and its isolated draft data.
   * Never permits deletion of published versions, published history, or documents with active publications.
   */
  static async discardDraftVersion(
    versionId: string,
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; deletedVersionId?: string; deletedDocumentId?: string; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: ver, error: fetchErr } = await supabase
      .from('exam_doc_versions')
      .select('id, document_id, version_number, review_status, is_published, exam_knowledge_documents:exam_knowledge_documents!document_id(id, status, current_published_version_id)')
      .eq('id', versionId)
      .single();

    if (fetchErr || !ver) {
      return { success: false, error: 'Draft version not found.' };
    }

    if (ver.is_published || ver.review_status === 'PUBLISHED') {
      return { success: false, error: 'Cannot discard published version. Published versions are immutable.' };
    }

    if (ver.review_status !== 'DRAFT' && ver.review_status !== 'AI_GENERATED') {
      return {
        success: false,
        error: `Cannot discard version in ${ver.review_status} status. Only DRAFT versions can be discarded.`,
      };
    }

    const doc = ver.exam_knowledge_documents as any;
    if (doc?.current_published_version_id === ver.id) {
      return { success: false, error: 'Cannot discard version that is marked as currently published.' };
    }

    // Count how many versions exist for this document
    const { count: versionCount, error: countErr } = await supabase
      .from('exam_doc_versions')
      .select('id', { count: 'exact', head: true })
      .eq('document_id', ver.document_id);

    if (countErr) {
      return { success: false, error: 'Failed to evaluate document version history.' };
    }

    // If this is the only version and the document is not published, remove parent document (cascades cleanly)
    if (versionCount === 1 && doc?.status !== 'PUBLISHED' && !doc?.current_published_version_id) {
      const { error: docDelErr } = await supabase
        .from('exam_knowledge_documents')
        .delete()
        .eq('id', ver.document_id);

      if (docDelErr) {
        return { success: false, error: docDelErr.message };
      }

      return { success: true, deletedVersionId: versionId, deletedDocumentId: ver.document_id };
    }

    // Otherwise, delete only this specific draft version (cascades to claims referencing this version)
    const { error: verDelErr } = await supabase
      .from('exam_doc_versions')
      .delete()
      .eq('id', versionId);

    if (verDelErr) {
      return { success: false, error: verDelErr.message };
    }

    return { success: true, deletedVersionId: versionId };
  }

  /**
   * 13. Update Draft Version Structured Payload
   * Allows modifying an unpublished, mutable draft version in place without creating new versions on every save.
   */
  static async updateDraftPayload(
    params: {
      versionId: string;
      structuredPayload: Partial<ExamKnowledgeDocumentSpec> | Record<string, any>;
      userId?: string;
    },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; versionId?: string; specHash?: string; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: ver, error: fetchErr } = await supabase
      .from('exam_doc_versions')
      .select('id, document_id, version_number, review_status, is_published, structured_payload')
      .eq('id', params.versionId)
      .single();

    if (fetchErr || !ver) {
      return { success: false, error: 'Draft version not found.' };
    }

    try {
      ExamKnowledgeService.assertMutable(ver);
    } catch (e: any) {
      return { success: false, error: e.message };
    }

    if (ver.is_published || ver.review_status === 'PUBLISHED') {
      return { success: false, error: 'Cannot update published version. Create a revision draft instead.' };
    }

    if (ver.review_status !== 'DRAFT' && ver.review_status !== 'AI_GENERATED') {
      return {
        success: false,
        error: `Only DRAFT versions can be edited. Version is currently ${ver.review_status}.`,
      };
    }

    const rawPayload = params.structuredPayload;
    if (!rawPayload || typeof rawPayload !== 'object') {
      return { success: false, error: 'Invalid structured payload.' };
    }

    const payload = sanitizeObjectCitationArtifacts(rawPayload);
    const jsonStr = JSON.stringify(payload);
    const specHash = crypto.createHash('sha256').update(jsonStr).digest('hex');
    const nowIso = new Date().toISOString();

    const { error: updateErr } = await supabase
      .from('exam_doc_versions')
      .update({
        structured_payload: payload,
        source_spec_hash: specHash,
        compiled_mdx: null, // Invalidate previous compilation when content changes
        compiled_artifact_hash: null,
        review_status: ver.review_status, // only DRAFT / AI_GENERATED reach here (checked above)
        updated_at: nowIso,
      })
      .eq('id', params.versionId);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    return { success: true, versionId: params.versionId, specHash };
  }

  /**
   * 14. Submit Draft Version for Academic Review
   * Transitions a draft from DRAFT/AI_GENERATED to IN_REVIEW.
   */
  static async submitDraftForReview(
    params: {
      versionId: string;
      feedback?: string;
      userId?: string;
    },
    supabaseClient?: AppSupabaseClient
  ): Promise<{ success: boolean; error?: string }> {
    const supabase = supabaseClient || (await createAdminServerSupabaseClient());

    const { data: ver, error: fetchErr } = await supabase
      .from('exam_doc_versions')
      .select('id, document_id, version_number, review_status, is_published, structured_payload')
      .eq('id', params.versionId)
      .single();

    if (fetchErr || !ver) {
      return { success: false, error: 'Draft version not found.' };
    }

    try {
      ExamKnowledgeService.assertMutable(ver);
    } catch (e: any) {
      return { success: false, error: e.message };
    }

    if (ver.is_published || ver.review_status === 'PUBLISHED') {
      return { success: false, error: 'Cannot submit published version.' };
    }

    if (ver.review_status !== 'DRAFT' && ver.review_status !== 'AI_GENERATED') {
      return {
        success: false,
        error: `Cannot submit for review. Version is currently ${ver.review_status}.`,
      };
    }

    const payload = ver.structured_payload as Partial<ExamKnowledgeDocumentSpec> | null;
    if (!payload?.contentSections || !Array.isArray(payload.contentSections) || payload.contentSections.length === 0) {
      return { success: false, error: 'Cannot submit draft without at least one content section.' };
    }

    const nowIso = new Date().toISOString();
    const { error: updateErr } = await supabase
      .from('exam_doc_versions')
      .update({
        review_status: 'IN_REVIEW',
        review_feedback: params.feedback || null,
        updated_at: nowIso,
      })
      .eq('id', params.versionId);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    return { success: true };
  }
}
