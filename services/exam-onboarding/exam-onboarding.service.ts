/**
 * COURAGE LIBRARY — EXAM ONBOARDING SERVICE
 * Phase 3J: Unified Multi-Exam Onboarding Studio & Control Plane
 */

import { isFeatureEnabled } from "@/config/features";
import { createAdminServerSupabaseClient } from '@/lib/supabase/server';
import { errorCode, reportWriteFailure } from '@/lib/ops/write-failure';
import { ExamReadinessService, ExamReadinessReport } from './exam-readiness.service';
import { ExamModuleRegistry } from '@/services/exam-knowledge/exam-module-registry';
import { ExamModuleKey } from '@/types/exam-knowledge';
import { ImportanceTier, RequiredDepth } from '@/types/learning-taxonomy';

export interface AdminExamListItem {
  id: string;
  title: string;
  slug: string;
  category: string;
  description?: string | null;
  isActive: boolean;
  conductingOrg: {
    id: string;
    name: string;
    slug: string;
    officialWebsite?: string | null;
    /** EXAM-LOGO-1 */
    logoPath?: string | null;
    logoAlt?: string | null;
  };
  /** EXAM-LOGO-1: the exam's own logo override (wins over the body's) */
  logoOverridePath?: string | null;
  logoOverrideAlt?: string | null;
  activeCycle?: {
    id: string;
    cycleYear: number;
    status: string;
  } | null;
  totalCyclesCount: number;
  totalPostsCount: number;
  totalPublishedModulesCount: number;
  readinessReport: ExamReadinessReport;
  createdAt: string;
  updatedAt: string;
}

/** EXAM-LOGO-1: a refusal the admin should read as is (no internal detail in it). */
export class ExamLogoRequiredError extends Error {
  readonly code = 'LOGO_REQUIRED';
}

export interface ConductingOrgItem {
  id: string;
  name: string;
  slug: string;
  officialWebsite?: string | null;
  isActive: boolean;
  /** EXAM-LOGO-1: the stored logo (orgs/<id>/<sha256>.webp) + its required alt text */
  logoPath?: string | null;
  logoAlt?: string | null;
}

export interface ExamPostItem {
  id?: string;
  examId: string;
  postName: string;
  postCode?: string | null;
  department?: string | null;
  ministry?: string | null;
  classificationGroup?: string | null;
  isGazetted?: boolean;
  payLevel?: number | null;
  gradePay?: number | null;
  cpcBasicPayMin?: number | null;
  cpcBasicPayMax?: number | null;
  isActive?: boolean;
  displayOrder?: number;
}

export interface CanonicalTaxonomySubject {
  id: string;
  name: string;
  slug: string;
  topics: {
    id: string;
    subjectId: string;
    name: string;
    slug: string;
  }[];
}

export interface SyllabusProjectionInput {
  examId: string;
  examCycleId?: string | null;
  subjects: {
    subjectId: string;
    displayOrder: number;
    topics: {
      topicId: string;
      weightageLevel?: 'high' | 'medium' | 'low';
      priority?: number;
      expectedQuestions?: number;
      notes?: string;
    }[];
  }[];
}

export interface OnboardingKnowledgeModuleStatus {
  moduleKey: ExamModuleKey;
  displayName: string;
  purpose: string;
  isCycleSpecific: boolean;
  requiresSources: boolean;
  status: 'NOT_STARTED' | 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'COMPILED' | 'PUBLISHED';
  documentId?: string;
  currentPublishedVersionId?: string | null;
  sourcesCount: number;
  claimsCount: number;
  lastUpdated?: string;
  studioUrl: string;
}

export interface ExamDeletionDependencies {
  cycles: number;
  posts: number;
  syllabi: number;
  topics: number;
  knowledgeDocuments: number;
  knowledgeVersions: number;
  sources: number;
  claims: number;
  questionMappings: number;
  mockTemplates: number;
  liveTests: number;
  testAttempts: number;
  userExamGoals: number;
  userExamReadiness: number;
  adaptiveTestConfigs: number;
  canonicalSyllabi: number;
  curriculumBlueprints: number;
  announcements: number;
}

export interface ExamDeletionEligibilityReport {
  eligible: boolean;
  reason: string;
  exam: {
    id: string;
    title: string;
    slug: string;
    isActive: boolean;
    category: string;
    createdAt: string;
  };
  dependencies: ExamDeletionDependencies;
  blockers: string[];
  warnings: string[];
}

export class ExamOnboardingService {
  static async getAdminExamsOverview(customSupabase?: any): Promise<{
    exams: AdminExamListItem[];
    totalExams: number;
    publishedExams: number;
    draftExams: number;
  }> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    const { data: exams, error: exErr } = await supabase
      .from('exams')
      .select(`
        id,
        org_id,
        title,
        slug,
        category,
        description,
        is_active,
        created_at,
        updated_at,
        logo_override_path,
        logo_override_alt,
        conducting_org:conducting_orgs(id, name, slug, official_website, is_active, logo_path, logo_alt)
      `)
      .order('created_at', { ascending: false });

    if (exErr) {
      throw new Error(`Failed to fetch admin exams: ${exErr.message}`);
    }

    const examIds = (exams || []).map((e: any) => e.id);
    if (examIds.length === 0) {
      return { exams: [], totalExams: 0, publishedExams: 0, draftExams: 0 };
    }

    const { data: cycles } = await supabase
      .from('exam_cycles')
      .select('id, exam_id, cycle_year, status')
      .in('exam_id', examIds);

    let docs: any[] = [];
    try {
      const { data: docData } = await supabase
        .from('exam_knowledge_documents')
        .select('id, exam_id, status, current_published_version_id')
        .in('exam_id', examIds);
      docs = docData || [];
    } catch (_) {
      docs = [];
    }

    const examList: AdminExamListItem[] = await Promise.all(
      (exams || []).map(async (exam: any) => {
        const examCycles = (cycles || []).filter((c: any) => c.exam_id === exam.id);
        const activeCycle = examCycles[0] || null;
        const examDocs = docs.filter((d: any) => d.exam_id === exam.id && d.status === 'PUBLISHED' && d.current_published_version_id);

        const readinessReport = await ExamReadinessService.evaluateReadiness(exam.id, activeCycle?.id, supabase).catch(() => ({
          status: exam.is_active ? 'PUBLISHED' : 'IN_PROGRESS',
          examId: exam.id,
          cycleId: activeCycle?.id || null,
          examTitle: exam.title,
          examSlug: exam.slug,
          isActive: Boolean(exam.is_active),
          isPublishable: false,
          readinessScore: 0,
          blockingIssuesCount: 1,
          warningsCount: 0,
          blockingIssues: [],
          warnings: [],
          completedChecks: [],
          dimensionBreakdown: {} as any,
          evaluatedAt: new Date().toISOString(),
        }));

        const orgData = Array.isArray(exam.conducting_org) ? exam.conducting_org[0] : exam.conducting_org;

        return {
          id: exam.id,
          title: exam.title,
          slug: exam.slug,
          category: exam.category || 'General',
          description: exam.description,
          isActive: Boolean(exam.is_active),
          conductingOrg: {
            id: orgData?.id || '',
            name: orgData?.name || 'Unassigned Organization',
            slug: orgData?.slug || '',
            officialWebsite: orgData?.official_website,
            logoPath: orgData?.logo_path ?? null,
            logoAlt: orgData?.logo_alt ?? null,
          },
          logoOverridePath: exam.logo_override_path ?? null,
          logoOverrideAlt: exam.logo_override_alt ?? null,
          activeCycle: activeCycle
            ? {
                id: activeCycle.id,
                cycleYear: activeCycle.cycle_year,
                status: activeCycle.status,
              }
            : null,
          totalCyclesCount: examCycles.length,
          totalPostsCount: 0,
          totalPublishedModulesCount: examDocs.length,
          readinessReport: readinessReport as ExamReadinessReport,
          createdAt: exam.created_at,
          updatedAt: exam.updated_at,
        };
      })
    );

    const publishedExams = examList.filter((e) => e.isActive).length;
    const draftExams = examList.filter((e) => !e.isActive).length;

    return {
      exams: examList,
      totalExams: examList.length,
      publishedExams,
      draftExams,
    };
  }

  static async getConductingOrgs(customSupabase?: any): Promise<ConductingOrgItem[]> {
    const supabase = customSupabase || createAdminServerSupabaseClient();
    const { data: orgs, error } = await supabase
      .from('conducting_orgs')
      .select('id, name, slug, official_website, is_active, logo_path, logo_alt')
      .order('name', { ascending: true });

    if (error) throw new Error(`Failed to fetch conducting organizations: ${error.message}`);
    return (orgs || []).map((o: any) => ({
      id: o.id,
      name: o.name,
      slug: o.slug,
      officialWebsite: o.official_website,
      isActive: Boolean(o.is_active),
      logoPath: o.logo_path ?? null,
      logoAlt: o.logo_alt ?? null,
    }));
  }

  static async createConductingOrg(
    name: string,
    slug?: string,
    officialWebsite?: string,
    customSupabase?: any
  ): Promise<ConductingOrgItem> {
    const supabase = customSupabase || createAdminServerSupabaseClient();
    const cleanName = name.trim();
    const cleanSlug = (slug || cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).trim();

    const { data: existing } = await supabase
      .from('conducting_orgs')
      .select('id, name, slug, official_website, is_active')
      .or(`slug.eq.${cleanSlug},name.ilike.${cleanName}`)
      .maybeSingle();

    if (existing) {
      return {
        id: existing.id,
        name: existing.name,
        slug: existing.slug,
        officialWebsite: existing.official_website,
        isActive: Boolean(existing.is_active),
      };
    }

    const { data: newOrg, error } = await supabase
      .from('conducting_orgs')
      .insert({
        name: cleanName,
        slug: cleanSlug,
        official_website: officialWebsite?.trim() || null,
        is_active: true,
      })
      .select('id, name, slug, official_website, is_active')
      .single();

    if (error) {
      throw new Error(`Failed to create conducting organization: ${error.message}`);
    }

    return {
      id: newOrg.id,
      name: newOrg.name,
      slug: newOrg.slug,
      officialWebsite: newOrg.official_website,
      isActive: Boolean(newOrg.is_active),
    };
  }

  /** HOME-1: a public, active exam category (never the internal one), or an error the forms show as is. */
  static async resolveCategory(categoryId: string, customSupabase?: any): Promise<{ id: string; name: string }> {
    const supabase = customSupabase || createAdminServerSupabaseClient();
    if (!/^[0-9a-f-]{36}$/i.test(categoryId)) throw new ExamLogoRequiredError('Choose the exam category.');
    const { data } = await supabase.from('exam_categories').select('id, name, is_active, is_internal').eq('id', categoryId).maybeSingle();
    if (!data || !data.is_active || data.is_internal) throw new ExamLogoRequiredError('Choose an active exam category (Exams › Categories).');
    return { id: data.id, name: data.name };
  }

  static async createExamDraft(
    params: {
      title: string;
      slug?: string;
      orgId?: string;
      category?: string;
      /** HOME-1 (128): the exam category; omitted (the importer) → the hidden internal category (DB default) */
      categoryId?: string;
      description?: string;
      cycleYear?: number;
    },
    customSupabase?: any
  ): Promise<{ examId: string; slug: string; title: string; cycleId?: string; cycleYear?: number }> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    const title = params.title.trim();
    if (!title) throw new Error('Exam title is required.');

    const slug = (
      params.slug ||
      title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    ).trim();

    const { data: existingSlug } = await supabase
      .from('exams')
      .select('id, title, slug')
      .eq('slug', slug)
      .maybeSingle();

    if (existingSlug) {
      throw new Error(`An exam with slug "${slug}" already exists (Title: "${existingSlug.title}"). Please choose a unique slug.`);
    }

    // EXAM-LOGO-1 (ruling 4): no "first org" fallback and no inline org creation for ANY caller (form, wizard,
    // importer). The exam's conducting body must exist, be active and have its official logo — enforced here, server-side.
    const orgId = params.orgId;
    if (!orgId) {
      throw new ExamLogoRequiredError('Choose the conducting body of the exam.');
    }
    const { data: org } = await supabase.from('conducting_orgs').select('id, name, is_active, logo_path').eq('id', orgId).maybeSingle();
    if (!org || !org.is_active) {
      throw new ExamLogoRequiredError('The conducting body was not found (or is inactive).');
    }
    if (!org.logo_path) {
      throw new ExamLogoRequiredError(`"${org.name}" has no logo yet. Upload its official logo in Exams › Conducting bodies, then create the exam.`);
    }

    const category = params.categoryId ? await this.resolveCategory(params.categoryId, supabase) : null;

    const { data: newExam, error: insertErr } = await supabase
      .from('exams')
      .insert({
        org_id: orgId,
        title,
        slug,
        ...(category ? { category_id: category.id } : {}),
        category: category?.name || params.category?.trim() || 'Internal',
        description: params.description?.trim() || null,
        is_active: false,
      })
      .select('id, title, slug')
      .single();

    if (insertErr) {
      throw new Error(`Failed to create draft exam: ${insertErr.message}`);
    }

    let createdCycleId: string | undefined;
    if (params.cycleYear) {
      try {
        const cycleRes = await this.createOrUpdateCycle(
          newExam.id,
          {
            cycleYear: params.cycleYear,
            cycleName: `${title} ${params.cycleYear}`,
            isActive: true,
          },
          supabase
        );
        createdCycleId = cycleRes.cycleId;
      } catch (cycleErr) {
        console.warn('Warning: Failed to create initial cycle for draft exam:', cycleErr);
      }
    }

    return {
      examId: newExam.id,
      slug: newExam.slug,
      title: newExam.title,
      cycleId: createdCycleId,
      cycleYear: params.cycleYear,
    };
  }

  static async updateExamIdentity(
    examId: string,
    params: {
      title?: string;
      slug?: string;
      orgId?: string;
      category?: string;
      categoryId?: string;
      description?: string;
    },
    customSupabase?: any
  ): Promise<void> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    const updatePayload: any = {
      updated_at: new Date().toISOString(),
    };

    if (params.title) updatePayload.title = params.title.trim();
    if (params.slug) updatePayload.slug = params.slug.trim().toLowerCase();
    if (params.orgId) updatePayload.org_id = params.orgId;
    if (params.categoryId) {
      const category = await this.resolveCategory(params.categoryId, supabase);
      updatePayload.category_id = category.id;
      updatePayload.category = category.name;
    } else if (params.category) updatePayload.category = params.category.trim();
    if (params.description !== undefined) updatePayload.description = params.description?.trim() || null;

    const { error } = await supabase.from('exams').update(updatePayload).eq('id', examId);
    if (error) {
      throw new Error(`Failed to update exam identity: ${error.message}`);
    }
  }

  static async createOrUpdateCycle(
    examId: string,
    params: {
      cycleId?: string;
      cycleYear: number;
      cycleName?: string;
      notificationDate?: string | null;
      applicationStartDate?: string | null;
      applicationEndDate?: string | null;
      tier1ExamDate?: string | null;
      isActive?: boolean;
    },
    customSupabase?: any
  ): Promise<{ cycleId: string; cycleYear: number }> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    if (params.cycleId) {
      const { data: updated, error } = await supabase
        .from('exam_cycles')
        .update({
          cycle_year: params.cycleYear,
          notification_date: params.notificationDate || null,
          application_start_date: params.applicationStartDate || null,
          application_end_date: params.applicationEndDate || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', params.cycleId)
        .eq('exam_id', examId)
        .select('id, cycle_year')
        .single();

      if (error) throw new Error(`Failed to update exam cycle: ${error.message}`);
      return { cycleId: updated.id, cycleYear: updated.cycle_year };
    }

    const { data: newCycle, error } = await supabase
      .from('exam_cycles')
      .insert({
        exam_id: examId,
        cycle_year: params.cycleYear,
        notification_date: params.notificationDate || null,
        application_start_date: params.applicationStartDate || null,
        application_end_date: params.applicationEndDate || null,
        status: 'upcoming',
      })
      .select('id, cycle_year')
      .single();

    if (error) throw new Error(`Failed to create exam cycle: ${error.message}`);
    return { cycleId: newCycle.id, cycleYear: newCycle.cycle_year };
  }

  static async saveExamPost(
    post: ExamPostItem,
    customSupabase?: any
  ): Promise<{ postId: string }> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    const postPayload = {
      exam_id: post.examId,
      post_name: post.postName.trim(),
      post_code: post.postCode?.trim() || null,
      department: post.department?.trim() || null,
      ministry: post.ministry?.trim() || null,
      classification_group: post.classificationGroup?.trim() || 'Group B',
      is_gazetted: Boolean(post.isGazetted),
      pay_level: post.payLevel ?? 7,
      grade_pay: post.gradePay ?? null,
      cpc_basic_pay_min: post.cpcBasicPayMin ?? null,
      cpc_basic_pay_max: post.cpcBasicPayMax ?? null,
      is_active: post.isActive ?? true,
      display_order: post.displayOrder ?? 0,
      updated_at: new Date().toISOString(),
    };

    try {
      if (post.id) {
        const { data: updated, error } = await supabase
          .from('exam_posts')
          .update(postPayload)
          .eq('id', post.id)
          .eq('exam_id', post.examId)
          .select('id')
          .single();

        if (error) throw error;
        return { postId: updated.id };
      }

      const { data: created, error } = await supabase
        .from('exam_posts')
        .insert(postPayload)
        .select('id')
        .single();

      if (error) throw error;
      return { postId: created.id };
    } catch (err) {
      // SEC-1B: no simulated success (previously returned 'simulated-post-id' on any failure).
      throw err;
    }
  }

  static async deleteExamPost(postId: string, examId: string, customSupabase?: any): Promise<void> {
    const supabase = customSupabase || createAdminServerSupabaseClient();
    // SEC-1B: a failed delete must surface (was swallowed and reported as success).
    const { error } = await supabase.from('exam_posts').delete().eq('id', postId).eq('exam_id', examId);
    if (error) throw error;
  }

  static async getCanonicalTaxonomy(customSupabase?: any): Promise<CanonicalTaxonomySubject[]> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    const [subjectsRes, topicsRes] = await Promise.all([
      supabase.from('subjects').select('id, name, slug').order('display_order', { ascending: true }),
      supabase.from('topics').select('id, subject_id, name, slug').order('display_order', { ascending: true }),
    ]);

    const subjects = subjectsRes.data || [];
    const topics = topicsRes.data || [];

    return subjects.map((s: any) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      topics: topics.filter((t: any) => t.subject_id === s.id).map((t: any) => ({
        id: t.id,
        subjectId: t.subject_id,
        name: t.name,
        slug: t.slug,
      })),
    }));
  }

  static async getKnowledgeStatusMatrix(
    examId: string,
    cycleId?: string | null,
    customSupabase?: any
  ): Promise<OnboardingKnowledgeModuleStatus[]> {
    const supabase = customSupabase || createAdminServerSupabaseClient();
    const allModuleDefs = ExamModuleRegistry.getAllModuleDefinitions();

    let docs: any[] = [];
    let totalSources = 0;
    let totalClaims = 0;

    try {
      const [docsRes, sourcesRes, claimsRes] = await Promise.all([
        supabase.from('exam_knowledge_documents').select('id, module_key, status, current_published_version_id, updated_at').eq('exam_id', examId),
        supabase.from('exam_sources').select('id, verification_status').eq('exam_id', examId),
        supabase.from('exam_claims').select('id, verification_status').eq('exam_id', examId),
      ]);
      docs = docsRes.data || [];
      totalSources = (sourcesRes.data || []).length;
      totalClaims = (claimsRes.data || []).length;
    } catch (_) {}

    return allModuleDefs.map((def) => {
      const doc = docs.find((d: any) => d.module_key === def.key);
      const isPublished = Boolean(doc && doc.status === 'PUBLISHED' && doc.current_published_version_id);
      const status: OnboardingKnowledgeModuleStatus['status'] = isPublished
        ? 'PUBLISHED'
        : doc?.status === 'APPROVED'
        ? 'APPROVED'
        : doc?.status === 'IN_REVIEW'
        ? 'IN_REVIEW'
        : doc
        ? 'DRAFT'
        : 'NOT_STARTED';

      const cycleParam = cycleId ? `&cycleId=${cycleId}` : '';
      const studioUrl = `/admin/exams/knowledge?examId=${examId}${cycleParam}&moduleKey=${def.key}`;

      return {
        moduleKey: def.key,
        displayName: def.displayName,
        purpose: def.purpose,
        isCycleSpecific: def.isCycleSpecific,
        requiresSources: def.requiresSources,
        status,
        documentId: doc?.id,
        currentPublishedVersionId: doc?.current_published_version_id,
        sourcesCount: totalSources,
        claimsCount: totalClaims,
        lastUpdated: doc?.updated_at,
        studioUrl,
      };
    });
  }

  static async publishExam(
    examId: string,
    cycleId?: string | null,
    customSupabase?: any
  ): Promise<{ success: boolean; readinessReport: ExamReadinessReport }> {
    const supabase = customSupabase || createAdminServerSupabaseClient();
    const report = await ExamReadinessService.evaluateReadiness(examId, cycleId, supabase);

    if (!report.isPublishable || report.blockingIssuesCount > 0) {
      const issues = report.blockingIssues.map((i) => `[${i.dimension}] ${i.title}`).join(', ');
      throw new Error(`Cannot publish exam. ${report.blockingIssuesCount} blocking issue(s) remaining: ${issues}`);
    }

    const { error: pubErr } = await supabase
      .from('exams')
      .update({
        is_active: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', examId);

    if (pubErr) {
      throw new Error(`Failed to activate exam: ${pubErr.message}`);
    }

    report.isActive = true;
    report.status = 'PUBLISHED';

    return {
      success: true,
      readinessReport: report,
    };
  }

  static async archiveExam(examId: string, customSupabase?: any): Promise<void> {
    const supabase = customSupabase || createAdminServerSupabaseClient();
    const { error } = await supabase.from('exams').update({ is_active: false, updated_at: new Date().toISOString() }).eq('id', examId);
    if (error) throw new Error(`Failed to archive exam: ${error.message}`);
  }

  static async evaluateExamDeletionEligibility(
    examId: string,
    customSupabase?: any
  ): Promise<ExamDeletionEligibilityReport> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    // 1. Fetch Exam record
    const { data: exam, error: examErr } = await supabase
      .from('exams')
      .select('id, title, slug, is_active, category, created_at')
      .eq('id', examId)
      .maybeSingle();

    if (examErr || !exam) {
      throw new Error(`Exam with ID "${examId}" not found or database query failed: ${examErr?.message || 'Not found'}`);
    }

    let queryFailed = false;

    try {
      // 2. Fetch cycles
      const { data: cycles, error: cycleErr } = await supabase.from('exam_cycles').select('id').eq('exam_id', examId);
      if (cycleErr) queryFailed = true;
      const cycleIds = (cycles || []).map((c: any) => c.id);

      // 3. Canonical syllabus (GAP2-4b): versions + their nodes. Any version blocks hard deletion — published and
      //    archived versions are immutable history and the version FK restricts exam deletion.
      let syllabiCount = 0;
      let topicsCount = 0;
      {
        const { data: versions, error: verErr } = await supabase.from('exam_syllabus_versions').select('id').eq('exam_id', examId);
        if (verErr) queryFailed = true;
        syllabiCount = (versions || []).length;
        const versionIds = (versions || []).map((v: { id: string }) => v.id);
        if (versionIds.length > 0) {
          const { count: nodeCount, error: nodeErr } = await supabase.from('exam_syllabus_nodes').select('*', { count: 'exact', head: true }).in('syllabus_version_id', versionIds);
          if (nodeErr) queryFailed = true;
          topicsCount = nodeCount || 0;
        }
      }

      // 4. Fetch knowledge docs & versions
      let docsCount = 0;
      let docVersionsCount = 0;
      const { data: docs, error: docErr } = await supabase.from('exam_knowledge_documents').select('id').eq('exam_id', examId);
      if (docErr) queryFailed = true;
      docsCount = (docs || []).length;
      const docIds = (docs || []).map((d: any) => d.id);
      if (docIds.length > 0) {
        const { count: vCount, error: vErr } = await supabase.from('exam_doc_versions').select('*', { count: 'exact', head: true }).in('document_id', docIds);
        if (vErr) queryFailed = true;
        docVersionsCount = vCount || 0;
      }

      // 5. Query dependency counts safely
      const getCount = async (table: string, column: string = 'exam_id'): Promise<number> => {
        try {
          const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true }).eq(column, examId);
          if (error) {
            if (error.code === '42P01' || error.message?.includes('does not exist')) {
              return 0;
            }
            queryFailed = true;
            return 0;
          }
          return count || 0;
        } catch {
          queryFailed = true;
          return 0;
        }
      };

      const [
        postsCount,
        sourcesCount,
        claimsCount,
        questionMappingsCount,
        mockTemplatesCount,
        liveTestsCount,
        userGoalsCount,
        userReadinessCount,
        adaptiveConfigsCount,
        canonicalSyllabiCount,
        blueprintsCount,
        announcementsCount
      ] = await Promise.all([
        getCount('exam_posts'),
        getCount('exam_sources'),
        getCount('exam_claims'),
        getCount('questions'), // EXAM-QUESTION-LINK-1: the exam's OWN questions (questions.exam_id; mappings are no longer written)
        getCount('mock_templates'),
        (isFeatureEnabled("LIVE_TESTS") ? getCount('live_tests') : Promise.resolve(0)),
        getCount('user_exam_goals'),
        getCount('user_exam_readiness'),
        (isFeatureEnabled("ADAPTIVE") ? getCount('adaptive_test_configs') : Promise.resolve(0)),
        getCount('exam_canonical_syllabi'),
        getCount('curriculum_blueprints'),
        getCount('exam_announcements'),
      ]);

      let testAttemptsCount = 0;
      if (mockTemplatesCount > 0) {
        try {
          const { data: mtData } = await supabase.from('mock_templates').select('id').eq('exam_id', examId);
          const templateIds = (mtData || []).map((t: any) => t.id);
          if (templateIds.length > 0) {
            const { data: mTests } = await supabase.from('mock_tests').select('id').in('template_id', templateIds);
            const mockTestIds = (mTests || []).map((m: any) => m.id);
            if (mockTestIds.length > 0) {
              const { count: aCount } = await supabase.from('test_attempts').select('*', { count: 'exact', head: true }).in('mock_test_id', mockTestIds);
              testAttemptsCount = aCount || 0;
            }
          }
        } catch (_) {}
      }

      const dependencies: ExamDeletionDependencies = {
        cycles: cycleIds.length,
        posts: postsCount,
        syllabi: syllabiCount,
        topics: topicsCount,
        knowledgeDocuments: docsCount,
        knowledgeVersions: docVersionsCount,
        sources: sourcesCount,
        claims: claimsCount,
        questionMappings: questionMappingsCount,
        mockTemplates: mockTemplatesCount,
        liveTests: liveTestsCount,
        testAttempts: testAttemptsCount,
        userExamGoals: userGoalsCount,
        userExamReadiness: userReadinessCount,
        adaptiveTestConfigs: adaptiveConfigsCount,
        canonicalSyllabi: canonicalSyllabiCount,
        curriculumBlueprints: blueprintsCount,
        announcements: announcementsCount,
      };

      const blockers: string[] = [];
      const warnings: string[] = [];

      if (queryFailed) {
        blockers.push('Failed to query dependency data or database connection was interrupted. Deletion is blocked for data safety.');
      }
      if (dependencies.syllabi > 0) {
        blockers.push(`Syllabus versions exist (${dependencies.syllabi} version(s)). Syllabus history is permanent; archive or deactivate the exam instead.`);
      }

      if (dependencies.testAttempts > 0) {
        blockers.push(`Candidate test attempts exist (${dependencies.testAttempts} attempt(s)). Hard deletion would destroy student test history.`);
      }
      if (dependencies.userExamGoals > 0) {
        blockers.push(`Active student exam goals exist (${dependencies.userExamGoals} goal(s)).`);
      }
      if (dependencies.userExamReadiness > 0) {
        blockers.push(`Student readiness score records exist (${dependencies.userExamReadiness} record(s)).`);
      }
      if (dependencies.mockTemplates > 0) {
        blockers.push(`Mock test blueprints exist (${dependencies.mockTemplates} template(s)).`);
      }
      if (dependencies.liveTests > 0) {
        blockers.push(`Live competition tests exist (${dependencies.liveTests} test(s)).`);
      }
      if (dependencies.adaptiveTestConfigs > 0) {
        blockers.push(`Adaptive testing engine configurations exist (${dependencies.adaptiveTestConfigs} config(s)).`);
      }
      if (dependencies.questionMappings > 0) {
        blockers.push(`Question bank practice items exist (${dependencies.questionMappings} mapping(s)).`);
      }
      if (Boolean(exam.is_active) && (dependencies.sources > 0 || dependencies.knowledgeDocuments >= 4)) {
        blockers.push(`Published canonical production examination with verified assets cannot be permanently deleted. Use Archive/Deactivate instead.`);
      }

      if (dependencies.knowledgeDocuments > 0) {
        warnings.push(`${dependencies.knowledgeDocuments} knowledge document(s) and ${dependencies.knowledgeVersions} version(s) will be permanently purged.`);
      }
      if (dependencies.syllabi > 0) {
        warnings.push(`${dependencies.syllabi} projected syllabus containing ${dependencies.topics} mapped topic(s) will be purged.`);
      }

      const eligible = blockers.length === 0;
      const reason = eligible
        ? 'Examination is eligible for permanent controlled deletion (0 protected candidate/assessment dependencies).'
        : `Deletion blocked: ${blockers.join('; ')}`;

      return {
        eligible,
        reason,
        exam: {
          id: exam.id,
          title: exam.title,
          slug: exam.slug,
          isActive: Boolean(exam.is_active),
          category: exam.category || 'General',
          createdAt: exam.created_at,
        },
        dependencies,
        blockers,
        warnings,
      };
    } catch (err: any) {
      // FAIL CLOSED
      return {
        eligible: false,
        reason: `Failed to evaluate deletion safety: ${err.message || 'Unknown query error'}. Failing closed for data safety.`,
        exam: {
          id: exam.id,
          title: exam.title,
          slug: exam.slug,
          isActive: Boolean(exam.is_active),
          category: exam.category || 'General',
          createdAt: exam.created_at,
        },
        dependencies: {
          cycles: 0, posts: 0, syllabi: 0, topics: 0, knowledgeDocuments: 0, knowledgeVersions: 0,
          sources: 0, claims: 0, questionMappings: 0, mockTemplates: 0, liveTests: 0, testAttempts: 0,
          userExamGoals: 0, userExamReadiness: 0, adaptiveTestConfigs: 0, canonicalSyllabi: 0, curriculumBlueprints: 0, announcements: 0
        },
        blockers: ['Safety evaluation failed or dependency state is ambiguous. Deletion is blocked.'],
        warnings: [],
      };
    }
  }

  static async deleteExam(
    examId: string,
    confirmationSlug: string,
    adminUserId?: string,
    adminUserEmail?: string,
    customSupabase?: any
  ): Promise<{ success: boolean; deletedExam: ExamDeletionEligibilityReport['exam'] }> {
    const supabase = customSupabase || createAdminServerSupabaseClient();

    // 1. Re-evaluate eligibility immediately before deletion
    const report = await this.evaluateExamDeletionEligibility(examId, supabase);
    if (!report.eligible) {
      throw new Error(`Cannot delete examination: ${report.reason}`);
    }

    // 2. Strict slug confirmation
    const normalizedInputSlug = (confirmationSlug || '').trim();
    if (normalizedInputSlug !== report.exam.slug) {
      throw new Error(`Slug confirmation mismatch. Expected "${report.exam.slug}" but received "${normalizedInputSlug}".`);
    }

    // 3. Try atomic server-authoritative RPC
    const validUuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const actorUuid = adminUserId && validUuidRegex.test(adminUserId) ? adminUserId : null;

    try {
      const { data: rpcResult, error: rpcErr } = await supabase.rpc('fn_delete_exam_controlled', {
        p_exam_id: examId,
        p_slug: normalizedInputSlug,
        p_actor_id: actorUuid,
        p_actor_email: adminUserEmail || 'admin@couragelibrary.com',
        p_reason: `Controlled deletion of draft/test fixture "${report.exam.title}" (${report.exam.slug})`,
      });

      if (!rpcErr && rpcResult?.success) {
        return {
          success: true,
          deletedExam: report.exam,
        };
      }
    } catch (_) {}

    // 4. Fallback top-down atomic child cleanup
    const { data: cycles } = await supabase.from('exam_cycles').select('id').eq('exam_id', examId);
    const cycleIds = (cycles || []).map((c: any) => c.id);

    // (GAP2-4b) no legacy exam_syllabi / exam_topics cleanup: eligibility blocks any exam that has a syllabus.

    const { data: docs } = await supabase.from('exam_knowledge_documents').select('id').eq('exam_id', examId);
    const docIds = (docs || []).map((d: any) => d.id);
    if (docIds.length > 0) {
      await supabase.from('exam_knowledge_documents').update({ current_published_version_id: null }).in('id', docIds);
      await supabase.from('exam_doc_versions').delete().in('document_id', docIds);
      await supabase.from('exam_knowledge_documents').delete().eq('exam_id', examId);
    }

    await Promise.all([
      supabase.from('exam_sources').delete().eq('exam_id', examId),
      supabase.from('exam_claims').delete().eq('exam_id', examId),
      supabase.from('exam_posts').delete().eq('exam_id', examId),
      supabase.from('exam_announcements').delete().eq('exam_id', examId),
    ]);

    if (cycleIds.length > 0) {
      await supabase.from('exam_cycles').delete().eq('exam_id', examId);
    }

    // 5. Delete the exam
    const { error: delErr } = await supabase.from('exams').delete().eq('id', examId);
    if (delErr) {
      throw new Error(`Failed to delete examination record: ${delErr.message}`);
    }

    // 6. Write audit log
    try {
      const { error: auditError } = await supabase.from('admin_audit_logs').insert({
        actor_id: actorUuid,
        actor_email: adminUserEmail || 'admin@couragelibrary.com',
        action_type: 'EXAMINATION_PERMANENTLY_DELETED',
        target_entity: 'exams',
        target_id: examId,
        old_value: {
          exam: report.exam,
          dependencies: report.dependencies,
        },
        new_value: null,
        reason: `Controlled deletion of draft/test fixture "${report.exam.title}" (${report.exam.slug})`,
        created_at: new Date().toISOString(),
      });
      if (auditError) reportWriteFailure({ fn: 'ExamOnboardingService.deleteExam', table: 'admin_audit_logs', op: 'insert', code: errorCode(auditError), ids: { examId } });
    } catch (auditErr) {
      console.warn('Warning: Failed to write admin audit log:', auditErr);
    }

    return {
      success: true,
      deletedExam: report.exam,
    };
  }
}
