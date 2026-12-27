/**
 * COURAGE LIBRARY — CURRICULUM COVERAGE & OPERATIONS SERVICE
 * Phase 3F.2: Curriculum Coverage, Authoring Scale & Content Operations
 * 
 * Core Capabilities:
 * 1. Multi-dimensional curriculum coverage matrix calculation (Exam x Subject x Topic x Unit x DocType)
 * 2. Strict derived state resolution across all 6 canonical document types:
 *    (NOT_CREATED, DRAFT, AI_GENERATED, IN_REVIEW, APPROVED, COMPILED, PUBLISHED, STALE)
 * 3. Question Bank authority & PYQ reference density tracking per topic/unit
 * 4. Multi-exam syllabus projection governance (maps existing canonical units, zero unit duplication)
 * 5. Curriculum Quality & Publishing Readiness Metrics
 * 6. Deduplication and governance guards for Learning Units and Documents
 */

import { createServerSupabaseClient, createAdminServerSupabaseClient } from '@/lib/supabase/server';
import type { AppSupabaseClient } from '@/lib/supabase/types';
import { pageAll } from '@/lib/supabase/page-all';
import { DocumentType, ReviewStatus } from '@/types/learning-compiler';
import {
  CANONICAL_DOCUMENT_TYPES,
  CoverageSlotStatus,
  DocumentSlotDetail,
  UnitCoverage,
  TopicCoverage,
  SubjectCoverage,
  CurriculumCoverageMatrix,
  CurriculumQualityMetrics,
} from '@/types/curriculum-coverage';

/** GAP2-4b: exam relevance of units comes from PUBLISHED canonical syllabus mappings (see PublishedTopicMappingRow). */
/** GAP2-4b: exam relevance of a canonical topic = the UNIT nodes of PUBLISHED syllabus versions that map it. */
interface PublishedTopicMappingRow {
  /** CA-2: the topic the mapping counts for (a SUBTOPIC / CONCEPT mapping rolls up to its topic) */
  topic_id: string | null;
  node: {
    weightage_tier: string | null;
    required_cognitive_depth: string | null;
    is_mandatory: boolean;
    version: { exam_id: string; exam: { id: string; title: string } | null } | null;
  } | null;
}
const PUBLISHED_TOPIC_MAPPINGS_SELECT =
  'topic_id, node:exam_syllabus_nodes!inner(weightage_tier, required_cognitive_depth, is_mandatory, version:exam_syllabus_versions!inner(exam_id, exam:exams(id, title)))';

/**
 * COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): one read of the matrix through pageAll (pages of 1,000, stable order +
 * .range). A cut-short read (pageAll's `max`) comes back as a failed read `{ message: "<table>: cut short" }`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each read keeps its own row shape (the service reads rows as any)
function pagedRead<T = any>(table: string, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  return pageAll<T>(build).then((r) => ({ data: r.data, error: r.error ?? (r.truncated ? { message: `${table}: cut short` } : null) }));
}
const isCutShort = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && / cut short$/.test(String((error as { message?: unknown }).message ?? ''));

export {
  CANONICAL_DOCUMENT_TYPES,
  type CoverageSlotStatus,
  type DocumentSlotDetail,
  type UnitCoverage,
  type TopicCoverage,
  type SubjectCoverage,
  type CurriculumCoverageMatrix,
  type CurriculumQualityMetrics,
};

export class CurriculumCoverageService {
  /**
   * Derive coverage slot status for a (learning_unit, document_type) pair
   */
  static deriveSlotStatus(
    doc: any | null | undefined,
    versions: any[] | null | undefined
  ): DocumentSlotDetail {
    if (!doc) {
      return {
        status: 'NOT_CREATED',
        documentId: null,
        canonicalSlug: null,
        versionId: null,
        versionNumber: null,
        isPublished: false,
      };
    }

    const docVersions = versions || [];
    const sortedVersions = [...docVersions].sort(
      (a, b) => (b.version_number || 0) - (a.version_number || 0)
    );
    const latestVersion = sortedVersions[0];
    const hasPublishedVersion = sortedVersions.some((v) => v.is_published);

    if (!latestVersion) {
      return {
        status: doc.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
        documentId: doc.id,
        canonicalSlug: doc.canonical_slug,
        versionId: null,
        versionNumber: null,
        isPublished: doc.status === 'PUBLISHED',
      };
    }

    let derivedStatus: CoverageSlotStatus = 'DRAFT';

    if (latestVersion.is_published) {
      derivedStatus = 'PUBLISHED';
    } else if (latestVersion.review_status === 'COMPILED') {
      derivedStatus = 'COMPILED';
    } else if (latestVersion.review_status === 'APPROVED') {
      derivedStatus = 'APPROVED';
    } else if (latestVersion.review_status === 'IN_REVIEW') {
      derivedStatus = 'IN_REVIEW';
    } else if (latestVersion.review_status === 'AI_GENERATED') {
      derivedStatus = 'AI_GENERATED';
    } else if (
      latestVersion.review_status === 'DRAFT' ||
      latestVersion.review_status === 'STRUCTURALLY_VALID' ||
      latestVersion.review_status === 'REJECTED'
    ) {
      if (hasPublishedVersion) {
        derivedStatus = 'STALE';
      } else {
        derivedStatus = 'DRAFT';
      }
    } else if (doc.status === 'PUBLISHED') {
      derivedStatus = 'PUBLISHED';
    }

    return {
      status: derivedStatus,
      documentId: doc.id,
      canonicalSlug: doc.canonical_slug,
      versionId: latestVersion.id,
      versionNumber: latestVersion.version_number,
      authorType: latestVersion.author_type,
      reviewStatus: latestVersion.review_status,
      isPublished: latestVersion.is_published || doc.status === 'PUBLISHED',
      updatedAt: latestVersion.updated_at || doc.updated_at,
    };
  }

  /**
   * Calculates the full multi-dimensional curriculum coverage matrix
   */
  /** Explicit "no data" matrix (HOTFIX-2): zeros and empty lists, flagged UNAVAILABLE — the UI shows a notice, not values. */
  static unavailableMatrix(reason: string): CurriculumCoverageMatrix {
    const byDocumentType = Object.fromEntries(
      CANONICAL_DOCUMENT_TYPES.map((dt) => [
        dt,
        { totalSlots: 0, publishedSlots: 0, draftSlots: 0, aiGeneratedSlots: 0, inReviewSlots: 0, approvedSlots: 0, compiledSlots: 0, notCreatedSlots: 0, coveragePct: 0 },
      ])
    ) as CurriculumCoverageMatrix['byDocumentType'];
    return {
      status: 'UNAVAILABLE',
      unavailableReason: reason,
      overall: {
        totalSubjects: 0,
        totalTopics: 0,
        totalUnits: 0,
        totalDocSlots: 0,
        publishedDocSlots: 0,
        draftDocSlots: 0,
        aiGeneratedDocSlots: 0,
        inReviewDocSlots: 0,
        approvedDocSlots: 0,
        compiledDocSlots: 0,
        notCreatedDocSlots: 0,
        overallCoveragePct: 0,
        totalLinkedQuestions: 0,
      },
      byDocumentType,
      subjects: [],
      exams: [],
    };
  }

  static async getCurriculumCoverageMatrix(
    supabaseClient?: AppSupabaseClient,
    filters?: {
      examId?: string;
      subjectId?: string;
      topicId?: string;
      search?: string;
      documentType?: DocumentType;
      status?: CoverageSlotStatus;
    }
  ): Promise<CurriculumCoverageMatrix> {
    const supabase = supabaseClient || (await createServerSupabaseClient());

    const [
      examsRes,
      subjectsRes,
      topicsRes,
      unitsRes,
      docsRes,
      versionsRes,
      questionsRes,
      examMappingsRes,
    ] = await Promise.all([
      // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): EVERY read of the matrix takes every row in pages of 1,000 (stable
      // order + .range; the Data API cuts at Max rows = 1,000 without saying so). A cut-short read counts as a failed
      // read: the matrix is UNAVAILABLE with the reason "<table>: cut short", never a smaller matrix.
      pagedRead('exams', (from, to) => supabase.from('exams').select('id, title, slug').eq('is_active', true).order('id').range(from, to)),
      pagedRead('subjects', (from, to) => supabase.from('subjects').select('id, name, slug, display_order').order('display_order', { ascending: true }).order('id').range(from, to)),
      pagedRead('topics', (from, to) => supabase.from('topics').select('id, subject_id, name, slug, display_order').order('display_order', { ascending: true }).order('id').range(from, to)),
      pagedRead('learning_units', (from, to) => supabase.from('learning_units').select('id, topic_id, subtopic_id, title, slug, unit_type, display_order, is_active').order('display_order', { ascending: true }).order('id').range(from, to)),
      pagedRead('learning_documents', (from, to) => supabase.from('learning_documents').select('id, learning_unit_id, canonical_slug, document_type, status, updated_at').order('id').range(from, to)),
      pagedRead('document_versions', (from, to) => supabase.from('document_versions').select('id, document_id, version_number, review_status, author_type, is_published, updated_at').order('id').range(from, to)),
      // ROW-LIMIT-FIX: every question (pages of 1,000); a cut-short read counts as a failed read (matrix unavailable)
      pageAll((from: number, to: number) => supabase.from('questions').select('id, canonical_topic_id, status').order('id').range(from, to))
        .then((r) => ({ data: r.data, error: r.error ?? (r.truncated ? { message: 'questions: cut short' } : null) })),
      pagedRead('exam_syllabus_canonical_mappings', (from, to) => supabase
        .from('exam_syllabus_canonical_mappings')
        .select(PUBLISHED_TOPIC_MAPPINGS_SELECT)
        .eq('node.node_kind', 'UNIT')
        .eq('node.version.status', 'PUBLISHED')
        .eq('node.version.is_active', true)
        .order('id')
        .range(from, to)),
    ]);

    const examsList = examsRes?.data || [];
    const subjectsList = subjectsRes?.data || [];
    const topicsList = topicsRes?.data || [];
    // GAP2-4b: a unit counts as live when is_active (learning_units has no is_published)
    const unitsList = unitsRes?.data;
    const documentsList = docsRes?.data || [];
    const versionsList = versionsRes?.data || [];
    const questionsList = questionsRes?.data || [];
    const examMappingsList = examMappingsRes?.data as PublishedTopicMappingRow[] | null | undefined;

    // HOTFIX-2 (decision #15): never synthesise coverage. Any failed source read → an explicit UNAVAILABLE matrix
    // (no units, documents, exam mappings or percentages are invented). An empty table is reported as empty.
    const failedReads = (
      [
        ['exams', examsRes],
        ['subjects', subjectsRes],
        ['topics', topicsRes],
        ['learning_units', unitsRes],
        ['learning_documents', docsRes],
        ['document_versions', versionsRes],
        ['questions', questionsRes],
        ['exam_syllabus_canonical_mappings', examMappingsRes],
      ] as const
    )
      .filter(([, res]) => !res || res.error)
      // COVERAGE-MAPPINGS-PAGING: a cut-short read names itself ("<table>: cut short"); any other failure names the table
      .map(([name, res]) => (isCutShort(res?.error) ? `${name}: cut short` : name));
    if (failedReads.length > 0 || !unitsList || !examMappingsList) {
      return CurriculumCoverageService.unavailableMatrix(`source reads failed: ${failedReads.join(', ') || 'learning_units / exam_syllabus_canonical_mappings'}`);
    }
    // GAP2-4b: exam coverage is defined by published syllabi; with none published there is nothing to measure against.
    if (examMappingsList.length === 0) {
      return CurriculumCoverageService.unavailableMatrix('no published syllabus yet (publish one in /admin/syllabus)');
    }

    // Map versions by document_id
    const versionsByDocId = new Map<string, any[]>();
    for (const ver of versionsList) {
      if (!versionsByDocId.has(ver.document_id)) {
        versionsByDocId.set(ver.document_id, []);
      }
      versionsByDocId.get(ver.document_id)!.push(ver);
    }

    // Map documents by (learning_unit_id + '_' + document_type)
    const docsByUnitAndType = new Map<string, any>();
    for (const doc of documentsList) {
      const key = `${doc.learning_unit_id}_${doc.document_type}`;
      docsByUnitAndType.set(key, doc);
    }

    // Map questions by canonical_topic_id
    const questionCountByTopicId = new Map<string, number>();
    for (const q of questionsList) {
      if (q.canonical_topic_id) {
        const current = questionCountByTopicId.get(q.canonical_topic_id) || 0;
        questionCountByTopicId.set(q.canonical_topic_id, current + 1);
      }
    }

    // Exam relevance by canonical topic (from PUBLISHED syllabus UNIT mappings); a unit inherits its topic's exams
    const examMappingsByTopicId = new Map<string, Array<{ examId: string; examTitle: string; requiredDepth?: string; importanceTier?: string; isMandatory: boolean }>>();
    for (const mapping of examMappingsList) {
      const topicId = mapping.topic_id;
      const examObj = mapping.node?.version?.exam;
      if (!topicId || !examObj || !mapping.node) continue;
      const list = examMappingsByTopicId.get(topicId) ?? [];
      if (!list.some((e) => e.examId === examObj.id)) {
        list.push({
          examId: examObj.id,
          examTitle: examObj.title,
          requiredDepth: mapping.node.required_cognitive_depth ?? undefined,
          importanceTier: mapping.node.weightage_tier ?? undefined,
          isMandatory: mapping.node.is_mandatory,
        });
      }
      examMappingsByTopicId.set(topicId, list);
    }

    // Counters for overall and by-doctype metrics
    let totalDocSlots = 0;
    let publishedDocSlots = 0;
    let draftDocSlots = 0;
    let aiGeneratedDocSlots = 0;
    let inReviewDocSlots = 0;
    let approvedDocSlots = 0;
    let compiledDocSlots = 0;
    let notCreatedDocSlots = 0;
    let totalLinkedQuestions = 0;

    const byDocTypeStats: Record<DocumentType, any> = {} as any;
    for (const dt of CANONICAL_DOCUMENT_TYPES) {
      byDocTypeStats[dt] = {
        totalSlots: 0,
        publishedSlots: 0,
        draftSlots: 0,
        aiGeneratedSlots: 0,
        inReviewSlots: 0,
        approvedSlots: 0,
        compiledSlots: 0,
        notCreatedSlots: 0,
        coveragePct: 0,
      };
    }

    const subjectCoverages: SubjectCoverage[] = [];

    for (const subject of subjectsList) {
      if (filters?.subjectId && subject.id !== filters.subjectId) {
        continue;
      }

      const subjectTopics = topicsList.filter((t: any) => t.subject_id === subject.id);
      const topicCoverages: TopicCoverage[] = [];

      let subTotalUnits = 0;
      let subPublishedUnits = 0;
      let subTotalDocSlots = 0;
      let subPublishedDocSlots = 0;
      let subLinkedQuestions = 0;

      for (const topic of subjectTopics) {
        if (filters?.topicId && topic.id !== filters.topicId) {
          continue;
        }

        const topicUnits = unitsList.filter((u: any) => u.topic_id === topic.id);
        const topicQuestionCount = questionCountByTopicId.get(topic.id) || 0;
        subLinkedQuestions += topicQuestionCount;

        const unitCoverages: UnitCoverage[] = [];
        let topPublishedUnits = 0;
        let topTotalDocSlots = 0;
        let topPublishedDocSlots = 0;

        for (const unit of topicUnits) {
          const unitMappedExams = (unit.topic_id ? examMappingsByTopicId.get(unit.topic_id) : undefined) || [];

          // Filter by examId if requested
          if (filters?.examId) {
            const hasExam = unitMappedExams.some((e: any) => e.examId === filters.examId);
            if (!hasExam) continue;
          }

          // Filter by search string if requested
          if (filters?.search && filters.search.trim()) {
            const query = filters.search.toLowerCase().trim();
            const matchesUnit = unit.title.toLowerCase().includes(query) || unit.slug.toLowerCase().includes(query);
            const matchesTopic = topic.name.toLowerCase().includes(query);
            const matchesSubject = subject.name.toLowerCase().includes(query);
            if (!matchesUnit && !matchesTopic && !matchesSubject) continue;
          }

          const docSlots: Record<DocumentType, DocumentSlotDetail> = {} as any;
          let unitPublishedDocs = 0;

          for (const docType of CANONICAL_DOCUMENT_TYPES) {
            const docKey = `${unit.id}_${docType}`;
            const doc = docsByUnitAndType.get(docKey);
            const versions = doc ? versionsByDocId.get(doc.id) : [];
            const slotDetail = this.deriveSlotStatus(doc, versions);

            docSlots[docType] = slotDetail;

            // Update stats
            totalDocSlots++;
            subTotalDocSlots++;
            topTotalDocSlots++;
            byDocTypeStats[docType].totalSlots++;

            if (slotDetail.status === 'PUBLISHED') {
              publishedDocSlots++;
              subPublishedDocSlots++;
              topPublishedDocSlots++;
              unitPublishedDocs++;
              byDocTypeStats[docType].publishedSlots++;
            } else if (slotDetail.status === 'DRAFT' || slotDetail.status === 'STALE') {
              draftDocSlots++;
              byDocTypeStats[docType].draftSlots++;
            } else if (slotDetail.status === 'AI_GENERATED') {
              aiGeneratedDocSlots++;
              byDocTypeStats[docType].aiGeneratedSlots++;
            } else if (slotDetail.status === 'IN_REVIEW') {
              inReviewDocSlots++;
              byDocTypeStats[docType].inReviewSlots++;
            } else if (slotDetail.status === 'APPROVED') {
              approvedDocSlots++;
              byDocTypeStats[docType].approvedSlots++;
            } else if (slotDetail.status === 'COMPILED') {
              compiledDocSlots++;
              byDocTypeStats[docType].compiledSlots++;
            } else if (slotDetail.status === 'NOT_CREATED') {
              notCreatedDocSlots++;
              byDocTypeStats[docType].notCreatedSlots++;
            }
          }

          // Check if slot filter applies
          if (filters?.documentType && filters?.status) {
            if (docSlots[filters.documentType]?.status !== filters.status) {
              continue;
            }
          }

          const isFullyPublished = unitPublishedDocs === CANONICAL_DOCUMENT_TYPES.length;
          const hasAnyPublished = unitPublishedDocs > 0;

          if (hasAnyPublished) {
            topPublishedUnits++;
            subPublishedUnits++;
          }

          unitCoverages.push({
            unitId: unit.id,
            unitTitle: unit.title,
            unitSlug: unit.slug,
            topicId: topic.id,
            topicName: topic.name,
            subjectId: subject.id,
            subjectName: subject.name,
            documentTypes: docSlots,
            mappedExams: unitMappedExams,
            linkedQuestionCount: topicQuestionCount,
            publishedDocCount: unitPublishedDocs,
            totalDocCount: CANONICAL_DOCUMENT_TYPES.length,
            isFullyPublished,
            hasAnyPublished,
          });
        }

        const topUnitsCount = unitCoverages.length;
        const topicCoveragePct =
          topTotalDocSlots > 0 ? Math.round((topPublishedDocSlots / topTotalDocSlots) * 100) : 0;

        subTotalUnits += topUnitsCount;

        topicCoverages.push({
          topicId: topic.id,
          topicName: topic.name,
          topicSlug: topic.slug,
          subjectId: subject.id,
          totalUnits: topUnitsCount,
          publishedUnits: topPublishedUnits,
          totalDocSlots: topTotalDocSlots,
          publishedDocSlots: topPublishedDocSlots,
          coveragePct: topicCoveragePct,
          linkedQuestionCount: topicQuestionCount,
          units: unitCoverages,
        });
      }

      const subCoveragePct =
        subTotalDocSlots > 0 ? Math.round((subPublishedDocSlots / subTotalDocSlots) * 100) : 0;
      totalLinkedQuestions += subLinkedQuestions;

      subjectCoverages.push({
        subjectId: subject.id,
        subjectName: subject.name,
        subjectSlug: subject.slug,
        totalUnits: subTotalUnits,
        publishedUnits: subPublishedUnits,
        totalDocSlots: subTotalDocSlots,
        publishedDocSlots: subPublishedDocSlots,
        coveragePct: subCoveragePct,
        linkedQuestionCount: subLinkedQuestions,
        topics: topicCoverages,
      });
    }

    // Calculate doctype percentages
    for (const dt of CANONICAL_DOCUMENT_TYPES) {
      const stats = byDocTypeStats[dt];
      stats.coveragePct =
        stats.totalSlots > 0 ? Math.round((stats.publishedSlots / stats.totalSlots) * 100) : 0;
    }

    const overallUnitsCount = subjectCoverages.reduce((acc, s) => acc + s.totalUnits, 0);
    const overallPct =
      totalDocSlots > 0 ? Math.round((publishedDocSlots / totalDocSlots) * 100) : 0;

    return {
      status: 'AVAILABLE',
      overall: {
        totalSubjects: subjectCoverages.length,
        totalTopics: subjectCoverages.reduce((acc, s) => acc + s.topics.length, 0),
        totalUnits: overallUnitsCount,
        totalDocSlots,
        publishedDocSlots,
        draftDocSlots,
        aiGeneratedDocSlots,
        inReviewDocSlots,
        approvedDocSlots,
        compiledDocSlots,
        notCreatedDocSlots,
        overallCoveragePct: overallPct,
        totalLinkedQuestions,
      },
      byDocumentType: byDocTypeStats,
      subjects: subjectCoverages,
      exams: examsList.map((e: any) => ({ id: e.id, title: e.title, slug: e.slug })),
    };
  }

  /**
   * Calculate high-level curriculum quality and publishing readiness metrics
   */
  static async getCurriculumQualityMetrics(supabaseClient?: AppSupabaseClient): Promise<CurriculumQualityMetrics> {
    const matrix = await this.getCurriculumCoverageMatrix(supabaseClient);
    const supabase = supabaseClient || (await createServerSupabaseClient());


    let totalUnits = 0;
    let mappedUnits = 0;
    let unmappedUnits = 0;
    let topicsWithQ = 0;
    let topicsWithoutQ = 0;

    for (const sub of matrix.subjects) {
      for (const top of sub.topics) {
        if (top.linkedQuestionCount > 0) {
          topicsWithQ++;
        } else {
          topicsWithoutQ++;
        }
        for (const u of top.units) {
          totalUnits++;
          if (u.mappedExams && u.mappedExams.length > 0) {
            mappedUnits++;
          } else {
            unmappedUnits++;
          }
        }
      }
    }

    const docStatusDist: Record<CoverageSlotStatus, number> = {
      NOT_CREATED: matrix.overall.notCreatedDocSlots,
      DRAFT: matrix.overall.draftDocSlots,
      AI_GENERATED: matrix.overall.aiGeneratedDocSlots,
      IN_REVIEW: matrix.overall.inReviewDocSlots,
      APPROVED: matrix.overall.approvedDocSlots,
      COMPILED: matrix.overall.compiledDocSlots,
      PUBLISHED: matrix.overall.publishedDocSlots,
      STALE: 0,
    };

    const docTypeReadiness: Record<DocumentType, { total: number; published: number; percentage: number }> =
      {} as any;

    for (const dt of CANONICAL_DOCUMENT_TYPES) {
      const stats = matrix.byDocumentType[dt];
      docTypeReadiness[dt] = {
        total: stats.totalSlots,
        published: stats.publishedSlots,
        percentage: stats.coveragePct,
      };
    }

    // Exam readiness breakdown
    const examReadiness = matrix.exams.map((ex) => {
      let exTotal = 0;
      let exPublished = 0;

      for (const sub of matrix.subjects) {
        for (const top of sub.topics) {
          for (const u of top.units) {
            const isMapped = u.mappedExams.some((me) => me.examId === ex.id);
            if (isMapped) {
              exTotal += u.totalDocCount;
              exPublished += u.publishedDocCount;
            }
          }
        }
      }

      const pct = exTotal > 0 ? Math.round((exPublished / exTotal) * 100) : 0;

      return {
        examId: ex.id,
        examTitle: ex.title,
        totalUnits: Math.round(exTotal / CANONICAL_DOCUMENT_TYPES.length),
        publishedUnits: Math.round(exPublished / CANONICAL_DOCUMENT_TYPES.length),
        readinessPct: pct,
      };
    });

    return {
      status: matrix.status, // UNAVAILABLE propagates: no metrics are derived from an unavailable matrix
      totalLearningUnits: totalUnits,
      mappedLearningUnits: mappedUnits,
      unmappedLearningUnits: unmappedUnits,
      topicsWithQuestions: topicsWithQ,
      topicsWithoutQuestions: topicsWithoutQ,
      totalQuestions: matrix.overall.totalLinkedQuestions,
      documentStatusDistribution: docStatusDist,
      documentTypeReadiness: docTypeReadiness,
      examReadiness,
    };
  }

  /**
   * Governance Guard: Check if a duplicate learning unit title or slug already exists under a topic
   */
  static async checkDuplicateLearningUnit(
    topicId: string,
    titleOrSlug: string,
    supabaseClient?: AppSupabaseClient
  ): Promise<{ exists: boolean; existingUnit?: any }> {
    const supabase = supabaseClient || (await createServerSupabaseClient());
    const slug = titleOrSlug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    try {
      const { data: bySlug } = await supabase
        .from('learning_units')
        .select('id, title, slug, topic_id')
        .eq('topic_id', topicId)
        .eq('slug', slug)
        .maybeSingle();

      if (bySlug) {
        return { exists: true, existingUnit: bySlug };
      }

      const { data: byTitle } = await supabase
        .from('learning_units')
        .select('id, title, slug, topic_id')
        .eq('topic_id', topicId)
        .ilike('title', titleOrSlug.trim())
        .maybeSingle();

      if (byTitle) {
        return { exists: true, existingUnit: byTitle };
      }
    } catch {
      // Table may not exist yet
    }

    return { exists: false };
  }

  /**
   * Governance Guard: Check if a document of the given type already exists for a learning unit
   */
  static async checkDuplicateDocument(
    learningUnitId: string,
    documentType: DocumentType,
    supabaseClient?: AppSupabaseClient
  ): Promise<{ exists: boolean; existingDoc?: any }> {
    const supabase = supabaseClient || (await createServerSupabaseClient());

    try {
      const { data: existing } = await supabase
        .from('learning_documents')
        .select('id, learning_unit_id, canonical_slug, document_type, status')
        .eq('learning_unit_id', learningUnitId)
        .eq('document_type', documentType)
        .maybeSingle();

      if (existing) {
        return { exists: true, existingDoc: existing };
      }
    } catch {
      // Table may not exist yet
    }

    return { exists: false };
  }

}
