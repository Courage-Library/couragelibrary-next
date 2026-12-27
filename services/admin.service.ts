import { errorCode, reportWriteFailure } from "@/lib/ops/write-failure";
import { QA_RUN_SLUG_LIKE } from "@/lib/qa/fixtures";
import { createServerSupabaseClient, createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { readAllRows } from "@/lib/supabase/page-all";
import { publishedStaticMocksByTemplate } from "@/lib/mocks/server-reads";
import { resolveExam, withDraftExams, type DraftCycleRow, type DraftExamRow } from "@/lib/admin/admin-exam-options";
import { UserProfileService } from "@/services/user-profile.service";
import { getAccess } from "@/lib/auth/access";
import { MockReadinessService, type MockActor } from "@/services/mock-readiness.service";
import { storedNumber } from "@/lib/mocks/mock-plan";
import { validAnswerKey } from "@/lib/questions/answer-key";
import { sourceTag } from "@/lib/questions/past-paper";
import {
  getIstCurrentDateTime,
  getIstTomorrowDateStr,
  validateFutureLaunchDateTime,
  mapUiTestTypeToDbTestType,
} from "@/lib/utils";
import { MOCK_KIND_FIELDS, isoWeekdayOf } from "@/lib/mocks/rules";

export {
  getIstCurrentDateTime,
  getIstTomorrowDateStr,
  validateFutureLaunchDateTime,
  mapUiTestTypeToDbTestType,
};

/**
 * EXAM-QUESTION-LINK-1 (decision #91): questions are exam-specific — count only the given exam's questions on these
 * topics (embedded `questions(id, exam_id)`). No exam → 0 (never another exam's bank).
 */
export function countExamQuestions(topics: Array<{ questions?: Array<{ exam_id?: string | null }> | null }>, examId: string | undefined | null): number {
  if (!examId) return 0;
  return topics.reduce((acc, t) => acc + (t.questions || []).filter((q) => q.exam_id === examId).length, 0);
}

/**
 * ADMIN-DRAFT-EXAMS: every exam (active AND draft) by id, read with the service role. The public policy on `exams` shows
 * active exams only, so a row of a DRAFT exam's cycle / pattern / section came back without its exam ("General Exam").
 * Admin pages only (each calls requireAdminPage first); a failed read keeps the embedded exam (old behaviour).
 */
async function adminExamsById(): Promise<Map<string, { id: string; title: string; slug: string }>> {
  const { data, error } = await createAdminServerSupabaseClient().from("exams").select("id, title, slug");
  if (error) return new Map();
  return new Map((data || []).map((e) => [e.id, e]));
}

export interface AdminCategoryItem {
  id: string;
  title: string;
  slug: string;
  category: string;
  description: string | null;
  isActive: boolean;
  patternsCount: number;
  schedulesCount: number;
  mockTestsCount: number;
  questionsCount: number;
  createdAt: string;
}

export interface AdminPatternItem {
  id: string;
  name: string;
  tierName: string | null;
  /** EXAM-INTAKE-1 E2: the cycle the pattern belongs to (a pattern is per cycle + tier) */
  cycleYear: number | null;
  durationMinutes: number;
  totalQuestions: number;
  totalMarks: number;
  negativeMarkValue: number;
  isActive: boolean;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  sectionsCount: number;
  mockTestsCount: number;
  questionsCount: number;
  createdAt: string;
  /** PASSAGE-GROUPS P2a (192): the most passage sets per section (read-only in P2a; null = not readable) */
  maxPassageSets?: number | null;
}

export interface AdminSectionItem {
  id: string;
  name: string;
  slug: string;
  categoryId?: string;
  categoryName?: string;
  categorySlug?: string;
  patternId?: string;
  patternName?: string;
  /** OFFICIAL-SECTION-NAMES-1: the master SUBJECT the section is linked to (lessons + questions come from it) */
  subjectName?: string;
  /** MOCK-SAFETY-1: the section's subject (root) — the key of the bank / published counts */
  subjectId?: string;
  questionCount: number;
  questionsInBank: number;
  /** MOCK-SAFETY-1 / SECTION-CARDS: questions a mock can draw (published, current PUBLISHED version with a valid key,
   *  this exam, this subject) — migration 160's rule; "Enough" / "Short" use THIS count */
  questionsPublished: number;
  topicsCount: number;
  marksPerQuestion: number;
  totalMarks: number;
  negativeMark: number;
  isActive: boolean;
  /** SECTION-CHOICE-GROUP: sections of a pattern with the same group are alternatives (the candidate takes one) */
  choiceGroup: string | null;
}

export interface DailyMockDayConfig {
  id?: string;
  templateId?: string;
  dayOfWeek: "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";
  dayLabel: string;
  testType: "daily_sectional" | "mixed" | "full_mock";
  patternId: string;
  patternName: string;
  activeSectionId: string | null;
  activeSectionName: string | null;
  activeSectionIds?: string[];
  activeSectionNames?: string[];
  questionCount: number;
  durationMinutes: number;
  totalMarks: number;
  negativeMark: number;
  language: "both" | "english" | "hindi";
  isActive: boolean;
}

export interface AdminDailyMockProgram {
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  launchDate: string;
  launchTime?: string;
  defaultLanguage: "both" | "english" | "hindi";
  isActive: boolean;
  isLaunched: boolean;
  status: "NOT_LAUNCHED" | "LIVE_ACTIVE" | "PARTIALLY_ACTIVE" | "DEACTIVATED";
  days: DailyMockDayConfig[];
  totalWeeklyQuestions: number;
  totalWeeklyMarks: number;
  activeDaysCount: number;
}

export interface AdminCategoryDailyProgramData {
  program: AdminDailyMockProgram;
  availablePatterns: Array<{
    id: string;
    name: string;
    durationMinutes: number;
    totalQuestions: number;
    totalMarks: number;
    negativeMarkValue: number;
    sections: Array<{
      id: string;
      name: string;
      questionCount: number;
      marksPerQuestion: number;
      negativeMark: number;
    }>;
  }>;
  categories: AdminCategoryItem[];
}

export interface AdminScheduleItem {
  id: string;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  cycleYear: number;
  notificationDate: string | null;
  applicationStartDate: string | null;
  applicationEndDate: string | null;
  examWindowStart: string | null;
  examWindowEnd: string | null;
  /** ADMIN-DATA-1 */
  admitCardDate: string | null;
  resultDate: string | null;
  officialNoticeUrl: string | null;
  totalVacancies: number | null;
  /** CYCLE-AI-PREFILL (176) */
  datesTentative: boolean;
  status: string;
  patternsCount: number;
  mockTestsCount: number;
  createdAt: string;
}

export interface AdminQuestionHierarchyItem {
  id: string;
  versionId: string;
  statement: string;
  difficulty: "easy" | "medium" | "hard";
  language: string;
  optionsType: "text" | "image" | "mixed";
  imageUrl: string | null;
  status: "published" | "draft" | "archived";
  createdAt: string;
  updatedAt: string;
  /**
   * ADMIN-UX-11 (owner D5, read-only): the lifecycle stage of the version the Bank shows (the current version; for a
   * question with no current version, its newest version), how it was added and its import batch. null = not read.
   */
  stage: string | null;
  origin: string | null;
  batchId: string | null;
  /** ADMIN-UX-11 (D5): questions.subtopic_id and its name (null = no subtopic) */
  subtopicId: string | null;
  subtopicName: string | null;
  // Hierarchy
  categoryId: string | null;
  categoryName: string;
  categorySlug: string | null;
  patternId: string | null;
  patternName: string;
  sectionId: string | null;
  sectionName: string;
  topicId: string | null;
  topicName: string;
  // PYQ Metadata
  isPyq: boolean;
  pyqYear: number | null;
  pyqSource: string | null;
  /** IMPORTER-POLISH-B: "2026-10-22", shift 1-6 and the full tag students see; null = unknown / not a past paper */
  pyqExamDate: string | null;
  pyqShift: number | null;
  pyqTag: string | null;
  timeSensitive: boolean;
  // Options & Correct Answer
  options: Array<{
    id: string;
    key: string;
    text: string;
    imageUrl: string | null;
    orderIndex: number;
  }>;
  /** null = no valid answer key (QB-KEY-1) */
  correctOptionKey: string | null;
  explanationMd: string;
  // Associations
  mockTestAssociations: Array<{
    mockTestId: string;
    mockTestTitle: string;
    sectionName: string;
    questionOrder: number;
  }>;
}

export interface AdminQuestionTaxonomy {
  /** requireSubtopic = exams.require_subtopic_on_publish (ADMIN-UX-11 D5, read-only) */
  exams: Array<{
    id: string; title: string; slug: string; category: string; requireSubtopic: boolean;
    /** ADMIN-UX-11: the shared exam picker's facts (embedded in the same read) */
    isActive: boolean; categoryId: string | null; categoryName: string | null; categoryOrder: number; isInternal: boolean;
  }>;
  patterns: Array<{ id: string; examId: string | null; name: string; tierName: string }>;
  subjects: Array<{ id: string; name: string; slug: string }>;
  topics: Array<{ id: string; subjectId: string; name: string; slug: string }>;
  mockTests: Array<{ id: string; title: string; slug: string }>;
  /** ADMIN-UX-11 (D5): active SUBTOPIC nodes under the topics (for "Set subtopic"); the one Bank read this lane adds */
  subtopics: Array<{ id: string; topicId: string; name: string }>;
}

export interface AdminQuestionSummaryKPIs {
  totalQuestions: number;
  activeQuestions: number;
  pyqQuestions: number;
  imageQuestions: number;
  unassignedQuestions: number;
  totalExams: number;
  totalPatterns: number;
  totalSections: number;
  totalTopics: number;
}

export interface AdminQuestionsPageData {
  questions: AdminQuestionHierarchyItem[];
  taxonomy: AdminQuestionTaxonomy;
  kpis: AdminQuestionSummaryKPIs;
}

/** OPS-LEAN-1 B5: question ids per `.in()` read of versions for questions without a current version (URL length). */
const NO_CURRENT_ID_CHUNK = 150;

export class AdminService {
  /**
   * Check if current user is admin/staff
   */
  static async checkIsAdminOrStaff(): Promise<{ isAdmin: boolean; userId?: string; userEmail?: string }> {
    // RBAC-FIX R-A: the team access read (lib/auth/access.ts) — a team member whose MFA is satisfied; no role name,
    // no app_metadata / user_metadata. Callers needing a specific permission use the guards in lib/auth/require-admin.ts.
    const s = await getAccess();
    if (s.state !== "user") return { isAdmin: false };
    const user = { id: s.user.id, email: s.user.email ?? undefined, user_metadata: s.user.user_metadata ?? undefined };
    const isAuthorized = s.access.isTeam && s.access.mfaOk;

    // Self-heal profile on admin access
    if (user) {
      await UserProfileService.ensureProfile(user);
    }

    return { isAdmin: isAuthorized, userId: user.id, userEmail: user.email };
  }

  /**
   * Admin Studio Overview KPIs
   * ADMIN-QA-EXCLUDE (owner (b), 2026-12-03): no user count here (it was unused and counted the QA accounts); the one
   * admin user count is the users directory's (fn_admin_user_counts, QA domain excluded).
   */
  static async getAdminOverview() {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    const [
      questionsCount,
      attemptsCount,
      articlesCount,
      coursesCount,
      mocksCount,
      patternsCount,
      categoriesCount,
      descriptiveCount,
      institutesCount,
      flagsCount,
      ordersCount,
    ] = await Promise.all([
      sb.from("questions").select("*", { count: "exact", head: true }),
      sb.from("test_attempts").select("*", { count: "exact", head: true }),
      // GAP2-2b: learning articles = learning_documents (legacy articles retired).
      sb.from("learning_documents").select("*", { count: "exact", head: true }),
      sb.from("courses").select("*", { count: "exact", head: true }),
      // PAY-1 B2b: clients lose direct reads of mock_tests — counted on the server, same visibility (published, static)
      createAdminServerSupabaseClient().from("mock_tests").select("*", { count: "exact", head: true }).eq("is_dynamic", false).eq("status", "published"),
      sb.from("exam_patterns").select("*", { count: "exact", head: true }),
      sb.from("exams").select("*", { count: "exact", head: true }),
      sb.from("descriptive_questions").select("*", { count: "exact", head: true }), // TYPES-1 B6 (Class B): descriptive_prompts never existed
      sb.from("institutes").select("*", { count: "exact", head: true }),
      sb.from("discussion_moderation_flags").select("*", { count: "exact", head: true }), // TYPES-1 B6 (Class B): community_moderation_flags never existed
      // PAY-1 B4: test-mode (QA) orders never count
      sb.from("payment_orders").select("*", { count: "exact", head: true }).eq("gateway_mode", "live"),
    ]);

    return {
      totalQuestions: questionsCount.count || 0,
      totalAttempts: attemptsCount.count || 0,
      totalArticles: articlesCount.count || 0,
      totalCourses: coursesCount.count || 0,
      totalMockTests: mocksCount.count || 0,
      totalPatterns: patternsCount.count || 0,
      totalCategories: categoriesCount.count || 0,
      totalDescriptive: descriptiveCount.count || 0,
      totalInstitutes: institutesCount.count || 0,
      pendingFlagsCount: flagsCount.count || 0,
      totalOrdersCount: ordersCount.count || 0,
    };
  }

  static async getOverviewMetrics() {
    return this.getAdminOverview();
  }

  /**
   * Admin: Categories (Exams) Listing with Child Entity Counts
   */
  static async getAdminCategories(opts: { includeDrafts?: boolean } = {}): Promise<AdminCategoryItem[]> {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    const { data: exams } = await sb
      .from("exams")
      .select(`
        id,
        title,
        slug,
        category,
        description,
        is_active,
        created_at,
        exam_cycles (
          id,
          cycle_year,
          status,
          exam_patterns (
            id,
            name,
            total_questions
          )
        ),
        mock_templates (
          id,
          title
        )
      `)
      .order("title", { ascending: true });
    const mocksByTemplate = await publishedStaticMocksByTemplate((exams || []).flatMap((e) => (e.mock_templates || []).map((t) => t.id)));
    for (const e of exams || []) for (const t of e.mock_templates || []) Object.assign(t, { mock_tests: mocksByTemplate.get(t.id) ?? [] });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listed: AdminCategoryItem[] = (exams || []).map((e: any) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cycles = e.exam_cycles || [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const patterns = cycles.flatMap((c: any) => c.exam_patterns || []);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const templates = e.mock_templates || [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mockTests = templates.flatMap((t: any) => t.mock_tests || []);

      // Calculate questions count
      let qCount = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mockTests.forEach((m: any) => {
        if (m.total_questions) qCount += m.total_questions;
      });

      return {
        id: e.id,
        title: e.title,
        slug: e.slug,
        category: e.category,
        description: e.description,
        isActive: e.is_active,
        patternsCount: patterns.length,
        schedulesCount: cycles.length,
        mockTestsCount: mockTests.length,
        questionsCount: qCount || patterns.reduce((acc: number, p: any) => acc + (p.total_questions || 0), 0),
        createdAt: e.created_at,
      };
    });
    if (!opts.includeDrafts) return listed;

    // ADMIN-DRAFT-EXAMS (owner, 2026-12-05): the setup pages (Patterns, Sections, Cycles) also list DRAFT exams — a pattern
    // comes BEFORE an exam goes live. Service role, admin pages only (after requireAdminPage); internal (QA) exams left
    // out. A failed read throws: the page shows its error, never a picker silently missing the draft exams.
    const admin = createAdminServerSupabaseClient();
    const [draftsRes, internalRes, cyclesRes] = await Promise.all([
      admin.from("exams").select("id, title, slug, category, category_id, description, is_active, created_at").eq("is_active", false).order("title"),
      admin.from("exam_categories").select("id").eq("is_internal", true),
      admin.from("exam_cycles").select("exam_id, status, exam_patterns(id, is_active, total_questions)").neq("status", "archived"),
    ]);
    if (draftsRes.error || internalRes.error || cyclesRes.error) throw new Error("ADMIN_DRAFT_EXAMS_READ_FAILED");
    return withDraftExams(
      listed,
      (draftsRes.data || []) as DraftExamRow[],
      (internalRes.data || []).map((c) => c.id),
      (cyclesRes.data || []) as unknown as DraftCycleRow[],
    ) as AdminCategoryItem[];
  }

  /**
   * Admin: Patterns Listing with Parent Category and Child Section Counts
   */
  static async getAdminPatterns(categoryFilter?: string): Promise<AdminPatternItem[]> {
    // PATTERN-INACTIVE-LIST (owner, 2026-12-06): the admin list reads EVERY pattern — active AND inactive, of active AND
    // draft exams — with the service role. The public policy on exam_patterns is is_active = true, so the signed-in
    // client never returned an inactive pattern (a new "Pattern from AI" pattern is inactive → the list said "No
    // patterns yet"). Called only from admin pages, after requireAdminPage. A failed read THROWS (a visible error page),
    // never an empty list.
    const sb = createAdminServerSupabaseClient();

    const [patternsRes, templatesRes, sectionsRes] = await Promise.all([
      sb.from("exam_patterns").select(`
        id,
        name,
        tier_name,
        duration_minutes,
        total_questions,
        total_marks,
        negative_mark_value,
        is_active,
        created_at,
        exam_cycles (
          id,
          cycle_year,
          status,
          exam_id,
          exams (
            id,
            title,
            slug
          )
        )
      `).order("created_at", { ascending: false }),
      sb.from("mock_templates").select("id, pattern_id"),
      // PATTERN-SECTION-COUNT (owner, 2026-12-06): each card counts ITS pattern's sections (was the legacy subjects row count)
      sb.from("pattern_sections").select("pattern_id"),
    ]);
    // PASSAGE-GROUPS P2a: the max-sets setting, read on its own so the list never fails on it (an error → not shown)
    const setsRes = await sb.from("exam_patterns").select("id, max_passage_sets_per_section");
    const maxSetsOf = new Map((setsRes.error ? [] : setsRes.data ?? []).map((r) => [r.id, r.max_passage_sets_per_section]));

    if (patternsRes.error) throw new Error("ADMIN_PATTERNS_READ_FAILED");
    if (sectionsRes.error) throw new Error("ADMIN_PATTERNS_READ_FAILED");
    const sectionsByPattern = new Map<string, number>();
    for (const r of sectionsRes.data || []) sectionsByPattern.set(r.pattern_id, (sectionsByPattern.get(r.pattern_id) ?? 0) + 1);
    const examById = await adminExamsById(); // ADMIN-DRAFT-EXAMS: a draft exam's pattern keeps its exam
    const mocksByTpl = await publishedStaticMocksByTemplate((templatesRes.data || []).map((t) => t.id));
    const templateList = (templatesRes.data || []).map((t) => ({ ...t, mock_tests: mocksByTpl.get(t.id) ?? [] }));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let list: AdminPatternItem[] = (patternsRes.data || []).map((p) => {
      const exam = resolveExam(p.exam_cycles?.exams, p.exam_cycles?.exam_id, examById);
      const linkedTemplates = templateList.filter((t: any) => t.pattern_id === p.id);
      const mockCount = linkedTemplates.reduce((acc: number, t: any) => acc + (t.mock_tests?.length || 0), 0);

      return {
        id: p.id,
        name: p.name,
        tierName: p.tier_name,
        cycleYear: p.exam_cycles?.cycle_year ?? null,
        durationMinutes: p.duration_minutes || 60,
        totalQuestions: p.total_questions || 0,
        totalMarks: p.total_marks || 0,
        negativeMarkValue: p.negative_mark_value || 0,
        isActive: p.is_active,
        categoryId: exam.id || "",
        categoryName: exam.title || "General Exam",
        categorySlug: exam.slug || "general",
        sectionsCount: sectionsByPattern.get(p.id) ?? 0,
        mockTestsCount: mockCount,
        questionsCount: p.total_questions || 0,
        createdAt: p.created_at,
        maxPassageSets: maxSetsOf.get(p.id) ?? null,
      };
    });

    if (categoryFilter && categoryFilter !== "ALL") {
      const filterLower = categoryFilter.toLowerCase();
      list = list.filter((p) => p.categoryId === categoryFilter || p.categorySlug.toLowerCase() === filterLower || p.categoryName.toLowerCase() === filterLower);
    }

    return list;
  }

  /**
   * Admin: Sections Listing with Subject Taxonomy and Question Counts
   */
  static async getAdminSections(patternFilter?: string, categoryFilter?: string): Promise<AdminSectionItem[]> {
    // PATTERN-INACTIVE-LIST: the sections of an INACTIVE pattern keep their pattern + exam (the embedded exam_patterns
    // row is hidden from the signed-in client by the public policy is_active = true) → service role, admin pages only,
    // after requireAdminPage. A failed read THROWS — never the "subjects as sections" fallback below.
    const sb = createAdminServerSupabaseClient();

    const [patternSectionsRes, subjectsRes] = await Promise.all([
      sb.from("pattern_sections").select(`
        id,
        section_name,
        num_questions,
        marks_per_question,
        negative_mark,
        section_order,
        created_at,
        pattern_id,
        subject_id,
        choice_group,
        exam_patterns (
          id,
          name,
          duration_minutes,
          exam_cycles (
            exam_id,
            exams (
              id,
              title,
              slug
            )
          )
        ),
        subjects:canonical_taxonomy_nodes!pattern_sections_subject_id_node_fkey (
          id,
          name,
          slug,
          topics:canonical_taxonomy_nodes!root_subject_id (
            id,
            name,
            node_type,
            questions!questions_canonical_topic_id_node_fkey (
              id,
              exam_id
            )
          )
        )
      `).order("section_order", { ascending: true }), // TYPES-1 B6 (Class B): legacy subjects/topics embeds failed after GAP2-3 (PGRST200)
      sb.from("canonical_taxonomy_nodes").select(`
        id,
        name,
        slug,
        is_active,
        topics:canonical_taxonomy_nodes!root_subject_id (
          id,
          name,
          node_type,
          questions!questions_canonical_topic_id_node_fkey (
            id
          )
        )
      `).eq("node_type", "SUBJECT").order("name", { ascending: true }), // TYPES-1 B6 (Class B): canonical SUBJECT nodes (GAP2-3)
    ]);

    if (patternSectionsRes.error) throw new Error("ADMIN_SECTIONS_READ_FAILED");
    const patternSections = patternSectionsRes.data || [];
    const examById = await adminExamsById(); // ADMIN-DRAFT-EXAMS: a draft exam's section keeps its exam
    const subjects = subjectsRes.data || [];

    // Map existing pattern sections
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let list: AdminSectionItem[] = patternSections.map((ps: any) => {
      const pat = ps.exam_patterns || {};
      const exam = resolveExam(pat.exam_cycles?.exams, pat.exam_cycles?.exam_id, examById);
      const subj = ps.subjects || {};
      const topics = (subj.topics || []).filter((t: { node_type?: string }) => t.node_type === "TOPIC");
      // EXAM-QUESTION-LINK-1 (decision #91): "in the question bank" = THIS exam's questions on the subject's topics only
      // (before: every question of the subject, whatever exam it was written for — SSC GD showed SSC CGL's bank)
      const bankCount = countExamQuestions(topics, exam.id);
      const reqCount = ps.num_questions || 25;
      const mpq = Number(ps.marks_per_question || 2.0);

      return {
        id: ps.id,
        name: ps.section_name || subj.name || "Section",
        slug: subj.slug || (ps.section_name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        categoryId: exam.id || "",
        categoryName: exam.title || "General Category",
        categorySlug: exam.slug || "general",
        patternId: ps.pattern_id || pat.id || "",
        patternName: pat.name || "General Pattern",
        subjectName: subj.name || undefined,
        questionCount: reqCount,
        questionsInBank: bankCount,
        questionsPublished: 0, // set below from fn_mock_section_counts
        subjectId: ps.subject_id || subj.id || "",
        topicsCount: topics.length,
        marksPerQuestion: mpq,
        totalMarks: Number((reqCount * mpq).toFixed(2)),
        negativeMark: storedNumber(ps.negative_mark, 0), // MOCK-SAFETY-1: 0 stays 0
        choiceGroup: ps.choice_group ?? null,
        isActive: true,
      };
    });

    // MOCK-SAFETY-1 / SECTION-CARDS: bank and published counts with the builder's own rule (fn_mock_section_counts,
    // migration 160: the subject's root, any node type), one call per exam; a failed read throws (never a guessed count)
    const byExam = new Map<string, AdminSectionItem[]>();
    for (const it of list) if (it.categoryId && it.subjectId) byExam.set(it.categoryId, [...(byExam.get(it.categoryId) || []), it]);
    for (const [examId, items] of byExam) {
      let counts: Map<string, { inBank: number; eligible: number }>;
      try {
        counts = await MockReadinessService.sectionCounts(examId, items.map((i) => i.subjectId as string), sb);
      } catch {
        throw new Error("ADMIN_SECTIONS_READ_FAILED");
      }
      for (const it of items) {
        const c = counts.get(it.subjectId as string);
        it.questionsInBank = c ? c.inBank : 0;
        it.questionsPublished = c ? c.eligible : 0;
      }
    }

    // Fallback: If no pattern_sections exist in database yet, map subjects across patterns
    if (list.length === 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      list = subjects.map((s: any) => {
        const topics = (s.topics || []).filter((t: { node_type?: string }) => t.node_type === "TOPIC");
        // EXAM-QUESTION-LINK-1: no pattern section → no exam unless the page is filtered by one; never every exam's bank
        const bankCount = countExamQuestions(topics, categoryFilter && categoryFilter !== "ALL" ? categoryFilter : undefined);
        return {
          id: s.id,
          name: s.name,
          slug: s.slug,
          categoryId: categoryFilter || "",
          categoryName: "All Categories",
          categorySlug: "general",
          patternId: patternFilter || "",
          patternName: "Standard Section",
          questionCount: 25,
          questionsInBank: bankCount,
          questionsPublished: 0, // no pattern section → no exam rule; never "Enough"
          topicsCount: topics.length,
          marksPerQuestion: 2.0,
          totalMarks: 50,
          negativeMark: 0.5,
          isActive: s.is_active,
          choiceGroup: null,
        };
      });
    }

    if (patternFilter && patternFilter !== "ALL") {
      list = list.filter((s) => s.patternId === patternFilter || s.patternName?.toLowerCase() === patternFilter.toLowerCase());
    }

    if (categoryFilter && categoryFilter !== "ALL") {
      const catLower = categoryFilter.toLowerCase();
      list = list.filter((s) => s.categoryId === categoryFilter || s.categorySlug?.toLowerCase() === catLower || s.categoryName?.toLowerCase() === catLower);
    }

    return list;
  }

  /**
   * Admin: Schedules (Exam Cycles) Listing
   */
  static async getAdminSchedules(categoryFilter?: string): Promise<AdminScheduleItem[]> {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    const { data: cycles } = await sb
      .from("exam_cycles")
      .select(`
        id,
        cycle_year,
        notification_date,
        application_start_date,
        application_end_date,
        exam_window_start,
        exam_window_end,
        admit_card_date,
        result_date,
        official_notice_url,
        total_vacancies,
        dates_tentative,
        status,
        created_at,
        exam_id,
        exams (
          id,
          title,
          slug
        ),
        exam_patterns (
          id,
          name
        )
      `)
      .order("cycle_year", { ascending: false });
    const examById = await adminExamsById(); // ADMIN-DRAFT-EXAMS: a draft exam's cycle keeps its exam

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let list: AdminScheduleItem[] = (cycles || []).map((c: any) => {
      const exam = resolveExam(c.exams, c.exam_id, examById);
      const patterns = c.exam_patterns || [];
      return {
        id: c.id,
        categoryId: exam.id || "",
        categoryName: exam.title || "General Exam",
        categorySlug: exam.slug || "general",
        cycleYear: c.cycle_year,
        notificationDate: c.notification_date,
        applicationStartDate: c.application_start_date,
        applicationEndDate: c.application_end_date,
        examWindowStart: c.exam_window_start,
        examWindowEnd: c.exam_window_end,
        admitCardDate: c.admit_card_date ?? null,
        resultDate: c.result_date ?? null,
        officialNoticeUrl: c.official_notice_url ?? null,
        totalVacancies: typeof c.total_vacancies === "number" ? c.total_vacancies : null,
        datesTentative: c.dates_tentative === true, // CYCLE-AI-PREFILL (176)
        status: c.status || "active",
        patternsCount: patterns.length,
        mockTestsCount: 1,
        createdAt: c.created_at,
      };
    });

    if (categoryFilter && categoryFilter !== "ALL") {
      const filterLower = categoryFilter.toLowerCase();
      list = list.filter((s) => s.categoryId === categoryFilter || s.categorySlug.toLowerCase() === filterLower || s.categoryName.toLowerCase() === filterLower);
    }

    return list;
  }

  /**
   * Admin: 100% Dynamic & UI-driven Daily Mock Program for a selected Category
   */
  static async getAdminDailyMockProgram(categoryFilter?: string): Promise<AdminCategoryDailyProgramData> {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    // 1. Fetch categories
    const categories = await this.getAdminCategories();
    if (categories.length === 0) {
      return {
        program: {
          categoryId: "",
          categoryName: "No Categories",
          categorySlug: "",
          launchDate: new Date().toISOString().split("T")[0],
          defaultLanguage: "both",
          isActive: false,
          isLaunched: false,
          status: "NOT_LAUNCHED",
          days: [],
          totalWeeklyQuestions: 0,
          totalWeeklyMarks: 0,
          activeDaysCount: 0,
        },
        availablePatterns: [],
        categories: [],
      };
    }

    const selectedCat = categoryFilter && categoryFilter !== "ALL"
      ? categories.find((c) => c.id === categoryFilter || c.slug === categoryFilter || c.title.toLowerCase() === categoryFilter.toLowerCase()) || categories[0]
      : categories[0];

    const categoryId = selectedCat.id;

    // 2. Fetch all patterns and sections for this category
    const [patternsRes, patternSectionsRes, templatesRes] = await Promise.all([
      sb.from("exam_patterns").select(`
        id,
        name,
        tier_name,
        duration_minutes,
        total_questions,
        total_marks,
        negative_mark_value,
        is_active,
        exam_cycles (
          exam_id
        )
      `),
      sb.from("pattern_sections").select(`
        id,
        section_name,
        num_questions,
        marks_per_question,
        negative_mark,
        section_order,
        pattern_id
      `).order("section_order", { ascending: true }),
      sb.from("mock_templates").select(`
        id,
        title,
        slug,
        test_type,
        is_active,
        description,
        exam_id,
        pattern_id
      `).eq("exam_id", categoryId),
    ]);

    // Filter patterns belonging to this category
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allPatterns = patternsRes.data || [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const categoryPatterns = allPatterns.filter((p: any) => {
      const cycleExamId = p.exam_cycles?.exam_id;
      return cycleExamId === categoryId || !cycleExamId;
    });

    const activePatternsList = categoryPatterns.length > 0 ? categoryPatterns : allPatterns;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sectionsList = patternSectionsRes.data || [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const availablePatterns = activePatternsList.map((p: any) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pSections = sectionsList.filter((s: any) => s.pattern_id === p.id);
      return {
        id: p.id,
        name: p.name,
        durationMinutes: p.duration_minutes || 60,
        totalQuestions: p.total_questions || 100,
        totalMarks: p.total_marks || 200,
        negativeMarkValue: storedNumber(p.negative_mark_value, 0.5), // 0 stays 0
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        sections: pSections.map((s: any) => ({
          id: s.id,
          name: s.section_name,
          questionCount: s.num_questions || 25,
          marksPerQuestion: Number(s.marks_per_question || 2.0),
          negativeMark: storedNumber(s.negative_mark, 0.5), // 0 stays 0
        })),
      };
    });

    // Default primary pattern
    const primaryPattern = availablePatterns[0] || {
      id: "00000000-0000-0000-0000-000000000001",
      name: "Standard Examination Pattern",
      durationMinutes: 60,
      totalQuestions: 100,
      totalMarks: 200,
      negativeMarkValue: 0.5,
      sections: [],
    };

    // 3. Map the 7 Days of the Week
    const daysOfWeek: Array<DailyMockDayConfig["dayOfWeek"]> = [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ];

    const dayLabels: Record<DailyMockDayConfig["dayOfWeek"], string> = {
      monday: "Monday",
      tuesday: "Tuesday",
      wednesday: "Wednesday",
      thursday: "Thursday",
      friday: "Friday",
      saturday: "Saturday",
      sunday: "Sunday",
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mocksByCatTpl = await publishedStaticMocksByTemplate((templatesRes.data || []).map((t) => t.id));
    const templates = (templatesRes.data || []).map((t) => ({ ...t, mock_tests: mocksByCatTpl.get(t.id) ?? [] }));
    let detectedLaunchDate = getIstTomorrowDateStr();
    let detectedLaunchTime = "09:00";
    let detectedLanguage: "both" | "english" | "hindi" = "both";

    const days: DailyMockDayConfig[] = daysOfWeek.map((day, idx) => {
      // Find template for this day
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const t = templates.find((tmp: any) => {
        if (tmp.slug === `${selectedCat.slug}-daily-${day}`) return true;
        if (tmp.slug?.endsWith(`-daily-${day}`)) return true;
        if (tmp.description && typeof tmp.description === "string" && tmp.description.includes(`"${day}"`)) return true;
        return false;
      });

      let meta: any = {};
      if (t?.description) {
        try {
          meta = JSON.parse(t.description);
          if (meta.launchDate) detectedLaunchDate = meta.launchDate;
          if (meta.launchTime) detectedLaunchTime = meta.launchTime;
          if (meta.defaultLanguage) detectedLanguage = meta.defaultLanguage;
        } catch {
          // ignore parsing error
        }
      }

      if (t) {
        const pat = availablePatterns.find((p: any) => p.id === t.pattern_id) || primaryPattern;
        const sec = pat.sections.find((s: any) => s.id === meta.activeSectionId || s.name === meta.activeSectionName);

        const testType = (t.test_type === "full_mock" || t.test_type === "mixed" || t.test_type === "daily_sectional")
          ? t.test_type
          : (idx <= 3 ? "daily_sectional" : idx <= 5 ? "mixed" : "full_mock");

        const qCount = meta.questionCount || (testType === "daily_sectional" ? 25 : testType === "mixed" ? 40 : pat.totalQuestions);
        const dur = meta.durationMinutes || (testType === "daily_sectional" ? 15 : testType === "mixed" ? 25 : pat.durationMinutes);
        const mpq = sec?.marksPerQuestion || 2.0;
        const marks = meta.totalMarks || (qCount * mpq);
        const neg = meta.negativeMark ?? (sec?.negativeMark || pat.negativeMarkValue);

        const secIds: string[] = meta.activeSectionIds || (sec?.id ? [sec.id] : meta.activeSectionId ? [meta.activeSectionId] : []);
        const secNames: string[] = meta.activeSectionNames || (sec?.name ? [sec.name] : meta.activeSectionName ? [meta.activeSectionName] : []);

        return {
          id: t.id,
          templateId: t.id,
          dayOfWeek: day,
          dayLabel: dayLabels[day],
          testType,
          patternId: pat.id,
          patternName: pat.name,
          activeSectionId: sec?.id || meta.activeSectionId || (pat.sections[idx]?.id || null),
          activeSectionName: sec?.name || meta.activeSectionName || (pat.sections[idx]?.name || null),
          activeSectionIds: secIds,
          activeSectionNames: secNames,
          questionCount: qCount,
          durationMinutes: dur,
          totalMarks: marks,
          negativeMark: neg,
          language: (meta.language as any) || detectedLanguage,
          isActive: t.is_active !== false,
        };
      }

      // Intelligent Default for new day
      const defaultSec = primaryPattern.sections[idx % (primaryPattern.sections.length || 1)];
      const defaultTestType = idx <= 3 ? "daily_sectional" : idx <= 5 ? "mixed" : "full_mock";
      const defQCount = defaultTestType === "daily_sectional" ? (defaultSec?.questionCount || 25) : defaultTestType === "mixed" ? 40 : primaryPattern.totalQuestions;
      const defDur = defaultTestType === "daily_sectional" ? 15 : defaultTestType === "mixed" ? 25 : primaryPattern.durationMinutes;
      const defMarks = defQCount * (defaultSec?.marksPerQuestion || 2.0);

      return {
        dayOfWeek: day,
        dayLabel: dayLabels[day],
        testType: defaultTestType,
        patternId: primaryPattern.id,
        patternName: primaryPattern.name,
        activeSectionId: defaultSec?.id || null,
        activeSectionName: defaultSec?.name || null,
        activeSectionIds: defaultSec?.id ? [defaultSec.id] : [],
        activeSectionNames: defaultSec?.name ? [defaultSec.name] : [],
        questionCount: defQCount,
        durationMinutes: defDur,
        totalMarks: defMarks,
        negativeMark: defaultSec?.negativeMark || primaryPattern.negativeMarkValue,
        language: detectedLanguage,
        isActive: true,
      };
    });

    const totalWeeklyQuestions = days.filter((d) => d.isActive).reduce((acc, d) => acc + d.questionCount, 0);
    const totalWeeklyMarks = days.filter((d) => d.isActive).reduce((acc, d) => acc + d.totalMarks, 0);
    const activeDaysCount = days.filter((d) => d.isActive).length;

    // Derive launched state from existing database mock_templates
    const categoryTemplates = templates.filter((tmp: any) => {
      if (tmp.slug === `${selectedCat.slug}-daily-monday` || tmp.slug?.startsWith(`${selectedCat.slug}-daily-`)) return true;
      if (tmp.exam_id === categoryId && tmp.slug?.includes("-daily-")) return true;
      return false;
    });

    const isLaunched = categoryTemplates.length > 0;
    const activeTemplatesCount = categoryTemplates.filter((t: any) => t.is_active !== false).length;

    let programStatus: "NOT_LAUNCHED" | "LIVE_ACTIVE" | "PARTIALLY_ACTIVE" | "DEACTIVATED" = "NOT_LAUNCHED";
    if (!isLaunched) {
      programStatus = "NOT_LAUNCHED";
    } else if (activeTemplatesCount === 0) {
      programStatus = "DEACTIVATED";
    } else if (activeTemplatesCount < 7) {
      programStatus = "PARTIALLY_ACTIVE";
    } else {
      programStatus = "LIVE_ACTIVE";
    }

    return {
      program: {
        categoryId,
        categoryName: selectedCat.title,
        categorySlug: selectedCat.slug,
        launchDate: detectedLaunchDate,
        launchTime: detectedLaunchTime,
        defaultLanguage: detectedLanguage,
        isActive: activeDaysCount > 0,
        isLaunched,
        status: programStatus,
        days,
        totalWeeklyQuestions,
        totalWeeklyMarks,
        activeDaysCount,
      },
      availablePatterns,
      categories,
    };
  }

  /**
   * Admin: Save Single Day of Daily Mock Program
   */
  static async saveAdminDailyMockDay(
    categoryId: string,
    dayConfig: DailyMockDayConfig,
    launchDate?: string,
    launchTime?: string,
    defaultLanguage?: string,
    actor: MockActor = { id: null, email: null }
  ): Promise<{ success: boolean; templateId?: string; error?: string; warning?: string }> {
    const supabase = createAdminServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    const { data: category } = await sb.from("exams").select("id, title, slug").eq("id", categoryId).single();
    if (!category) return { success: false, error: "Category not found." };

    // Get an exam_cycle_id for relational foreign key
    const { data: cycle } = await sb.from("exam_cycles").select("id").eq("exam_id", categoryId).limit(1).maybeSingle();
    let cycleId = cycle?.id;
    if (!cycleId) {
      const { data: newCycle } = await sb.from("exam_cycles").insert({
        exam_id: categoryId,
        cycle_year: new Date().getFullYear(),
        status: "active",
      }).select("id").single();
      cycleId = newCycle?.id;
    }
    if (!cycleId) return { success: false, error: "Could not resolve an exam cycle for this category." };

    const dbTestType = mapUiTestTypeToDbTestType(dayConfig.testType);
    const templateSlug = `${category.slug}-daily-${dayConfig.dayOfWeek}`;
    // MOCK-RULES 2a (193): the Daily Mock's kind and ISO weekday are real fields, written with the day's template
    const isoWeekday = isoWeekdayOf(dayConfig.dayOfWeek);
    if (!isoWeekday) return { success: false, error: "Unknown day of the week." };
    const dailyKind = MOCK_KIND_FIELDS("DAILY", isoWeekday);
    const descriptionJson = JSON.stringify({
      dayOfWeek: dayConfig.dayOfWeek,
      testFormat: dayConfig.testType,
      activeSectionId: dayConfig.activeSectionId,
      activeSectionName: dayConfig.activeSectionName,
      activeSectionIds: dayConfig.activeSectionIds || (dayConfig.activeSectionId ? [dayConfig.activeSectionId] : []),
      activeSectionNames: dayConfig.activeSectionNames || (dayConfig.activeSectionName ? [dayConfig.activeSectionName] : []),
      questionCount: dayConfig.questionCount,
      durationMinutes: dayConfig.durationMinutes,
      totalMarks: dayConfig.totalMarks,
      negativeMark: dayConfig.negativeMark,
      language: dayConfig.language,
      launchDate: launchDate || getIstTomorrowDateStr(),
      launchTime: launchTime || "09:00",
      defaultLanguage: defaultLanguage || "both",
    });

    // 1. Upsert mock_template
    const { data: existingTemplate } = await sb
      .from("mock_templates")
      .select("id")
      .eq("exam_id", categoryId)
      .eq("slug", templateSlug)
      .maybeSingle();

    let templateId = existingTemplate?.id;

    if (templateId) {
      const { error: updateErr } = await sb
        .from("mock_templates")
        .update({
          pattern_id: dayConfig.patternId,
          test_type: dbTestType,
          ...dailyKind, // MOCK-RULES 2a (193)
          title: `${category.title} Daily ${dayConfig.dayLabel}`,
          is_active: dayConfig.isActive,
          description: descriptionJson,
          updated_at: new Date().toISOString(),
        })
        .eq("id", templateId);

      if (updateErr) return { success: false, error: updateErr.message };
    } else {
      const { data: newTemplate, error: insertErr } = await sb
        .from("mock_templates")
        .insert({
          exam_id: categoryId,
          exam_cycle_id: cycleId,
          pattern_id: dayConfig.patternId,
          test_type: dbTestType,
          ...dailyKind, // MOCK-RULES 2a (193)
          slug: templateSlug,
          title: `${category.title} Daily ${dayConfig.dayLabel}`,
          is_active: dayConfig.isActive,
          is_free: true,
          description: descriptionJson,
        })
        .select("id")
        .single();

      if (insertErr) return { success: false, error: insertErr.message };
      templateId = newTemplate?.id;
    }

    // 2. Ensure corresponding mock_test row exists
    const testSlug = `${category.slug}-daily-${dayConfig.dayOfWeek}-mock`;
    const { data: existingTest } = await sb
      .from("mock_tests")
      .select("id")
      .eq("template_id", templateId)
      .maybeSingle();

    // MOCK-SAFETY-1: the mock row is written as a DRAFT (an inactive day unpublishes it); an active day is published
    // only through the checked path (MockReadinessService.publish: build all-or-nothing + published + audit). A day
    // that is short of questions is saved and its mock stays a draft, with a warning. Questions / marks come from the
    // sections (set at build; a draft shows its planned totals), never from the typed day values.
    let mockTestId: string | null = existingTest?.id ?? null;
    if (existingTest) {
      const { error: updErr } = await sb
        .from("mock_tests")
        .update({
          title: `${category.title} Daily ${dayConfig.dayLabel} Mock`,
          duration_minutes: dayConfig.durationMinutes,
          ...(dayConfig.isActive ? {} : { status: "draft" }),
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingTest.id);
      if (updErr) return { success: false, error: updErr.message };
    } else {
      const { data: newTest, error: insErr } = await sb
        .from("mock_tests")
        .insert({
          template_id: templateId,
          slug: testSlug,
          title: `${category.title} Daily ${dayConfig.dayLabel} Mock`,
          duration_minutes: dayConfig.durationMinutes,
          total_questions: 0,
          total_marks: 0,
          status: "draft",
          is_free: true,
        })
        .select("id")
        .single();
      if (insErr) return { success: false, error: insErr.message };
      mockTestId = newTest?.id ?? null;
      if (mockTestId) {
        const totals = await MockReadinessService.plannedTotals(mockTestId, sb);
        await sb.from("mock_tests").update({ total_questions: totals.questions, total_marks: totals.marks }).eq("id", mockTestId);
      }
    }

    if (dayConfig.isActive && mockTestId) {
      const pub = await MockReadinessService.publish(mockTestId, actor, sb);
      if (!pub.ok) return { success: true, templateId, warning: `${dayConfig.dayLabel} saved as a draft — ${pub.message}` };
    }

    return { success: true, templateId };
  }

  /**
   * Admin: Launch Entire 7-Day Daily Mock Program with Atomic Validation
   */
  static async saveAdminDailyMockProgram(
    categoryId: string,
    launchDate: string,
    launchTime: string,
    defaultLanguage: "both" | "english" | "hindi",
    days: DailyMockDayConfig[],
    actor: MockActor = { id: null, email: null }
  ): Promise<{ success: boolean; updatedCount: number; errors: string[]; warnings?: string[] }> {
    // 1. Validate Future Launch Date & Time in Asia/Kolkata
    const dateValidation = validateFutureLaunchDateTime(launchDate, launchTime);
    if (!dateValidation.isValid) {
      return {
        success: false,
        updatedCount: 0,
        errors: [dateValidation.error || "Launch date and time must be in the future."],
      };
    }

    // 2. Validate at least one active day
    const activeDays = days.filter((d) => d.isActive);
    if (activeDays.length === 0) {
      return {
        success: false,
        updatedCount: 0,
        errors: ["At least one active day is required to launch the weekly program."],
      };
    }

    // 3. Pre-validate all day configurations before database mutation
    for (const day of activeDays) {
      if (!day.patternId) {
        return {
          success: false,
          updatedCount: 0,
          errors: [`${day.dayLabel}: Pattern blueprint is required.`],
        };
      }
      if (day.questionCount <= 0) {
        return {
          success: false,
          updatedCount: 0,
          errors: [`${day.dayLabel}: Question count must be greater than 0.`],
        };
      }
      if (day.durationMinutes <= 0) {
        return {
          success: false,
          updatedCount: 0,
          errors: [`${day.dayLabel}: Duration must be greater than 0 minutes.`],
        };
      }
      if (day.totalMarks <= 0) {
        return {
          success: false,
          updatedCount: 0,
          errors: [`${day.dayLabel}: Total marks must be greater than 0.`],
        };
      }
    }

    // 4. Atomic Execution across all 7 days
    let updatedCount = 0;
    const errors: string[] = [];
    const warnings: string[] = [];

    for (const day of days) {
      const res = await this.saveAdminDailyMockDay(
        categoryId,
        day,
        launchDate,
        launchTime,
        defaultLanguage,
        actor
      );
      if (res.warning) warnings.push(res.warning); // MOCK-SAFETY-1: a short day is saved as a draft
      if (res.success) {
        updatedCount++;
      } else {
        errors.push(`${day.dayLabel}: ${res.error || "Failed to update"}`);
      }
    }

    return { success: errors.length === 0, updatedCount, errors, warnings };
  }

  /**
   * Admin: Update Entire 7-Day Daily Mock Program Configuration (Safe Modification for Live Programs)
   */
  static async updateAdminDailyMockProgram(
    categoryId: string,
    launchDate: string,
    launchTime: string,
    defaultLanguage: "both" | "english" | "hindi",
    days: DailyMockDayConfig[],
    actor: MockActor = { id: null, email: null }
  ): Promise<{ success: boolean; updatedCount: number; errors: string[]; warnings: string[] }> {
    let updatedCount = 0;
    const errors: string[] = [];
    const warnings: string[] = [];

    for (const day of days) {
      const res = await this.saveAdminDailyMockDay(
        categoryId,
        day,
        launchDate,
        launchTime,
        defaultLanguage,
        actor
      );
      if (res.warning) warnings.push(res.warning); // MOCK-SAFETY-1: a short day is saved as a draft
      if (res.success) {
        updatedCount++;
      } else {
        errors.push(`${day.dayLabel}: ${res.error || "Save error"}`);
      }
    }

    return {
      success: errors.length === 0,
      updatedCount,
      errors,
      warnings,
    };
  }

  /**
   * Admin: Deactivate Entire 7-Day Daily Mock Program with Server Validation
   */
  static async deactivateAdminDailyMockProgram(
    categoryId: string,
    confirmationText: string
  ): Promise<{ success: boolean; deactivatedCount: number; error?: string }> {
    if (confirmationText !== "DEACTIVATE") {
      return { success: false, deactivatedCount: 0, error: "Invalid confirmation text. Must type DEACTIVATE." };
    }

    const supabase = createAdminServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    const { data: category } = await sb.from("exams").select("id, title, slug").eq("id", categoryId).single();
    if (!category) return { success: false, deactivatedCount: 0, error: "Category not found." };

    // 1. Fetch all templates for this daily program
    const { data: templates, error: fetchErr } = await sb
      .from("mock_templates")
      .select("id, slug")
      .eq("exam_id", categoryId)
      .like("slug", `${category.slug}-daily-%`);

    if (fetchErr) return { success: false, deactivatedCount: 0, error: fetchErr.message };

    const templateIds = (templates || []).map((t: any) => t.id);

    if (templateIds.length > 0) {
      // 2. Set mock_templates is_active = false
      const { error: templateUpdateErr } = await sb
        .from("mock_templates")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .in("id", templateIds);

      if (templateUpdateErr) return { success: false, deactivatedCount: 0, error: templateUpdateErr.message };

      // 3. Set corresponding mock_tests status = 'draft'
      await sb
        .from("mock_tests")
        .update({ status: "draft", updated_at: new Date().toISOString() })
        .in("template_id", templateIds);
    }

    return { success: true, deactivatedCount: templateIds.length };
  }

  /**
   * Admin: Toggle a Single Daily Mock Day Status
   */
  static async toggleDailyMockDayStatus(templateId: string, currentActive: boolean, actor: MockActor = { id: null, email: null }): Promise<{ success: boolean; error?: string; warning?: string }> {
    const supabase = createAdminServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    const newActive = !currentActive;
    const { error: tErr } = await sb
      .from("mock_templates")
      .update({ is_active: newActive, updated_at: new Date().toISOString() })
      .eq("id", templateId);

    if (tErr) return { success: false, error: tErr.message };

    // MOCK-SAFETY-1: deactivating unpublishes; activating publishes only through the checked path (a short mock stays a
    // draft and the toggle says why)
    if (!newActive) {
      await sb.from("mock_tests").update({ status: "draft", updated_at: new Date().toISOString() }).eq("template_id", templateId);
      return { success: true };
    }
    const { data: mocks, error: mErr } = await sb.from("mock_tests").select("id").eq("template_id", templateId);
    if (mErr) return { success: false, error: mErr.message };
    const shortMsgs: string[] = [];
    for (const m of mocks || []) {
      const pub = await MockReadinessService.publish(m.id, actor, sb);
      if (!pub.ok) shortMsgs.push(pub.message);
    }
    return shortMsgs.length ? { success: true, warning: `Day activated, but its mock stays a draft — ${shortMsgs.join(" ")}` } : { success: true };
  }

  /**
   * Admin: Complete Question Bank Hierarchy & Metadata
   */
  static async getAdminQuestionsWithHierarchy(): Promise<AdminQuestionsPageData> {
    const supabase = createAdminServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase;

    // 1. Fetch Questions with full relational hierarchy
    const [questionsRes, examsRes, patternsRes, subjectsRes, topicsRes, mockTestsRes, patternSectionsRes, subtopicRows] =
      await Promise.all([
        // ROW-LIMIT-FIX: every question, in pages of 1,000 (Max rows = 1000); a failed or cut-short read throws
        // (the page shows its error state) — never a silently shorter question bank. Stable order: created_at, id.
        readAllRows("admin question bank (questions)", (from, to) => sb
          .from("questions")
          .select(`
            id,
            canonical_topic_id,
            exam_id,
            subtopic_id,
            status,
            time_sensitive,
            created_at,
            updated_at,
            topics:canonical_taxonomy_nodes!questions_canonical_topic_id_node_fkey (
              id,
              name,
              slug,
              subject_id:root_subject_id
            ),
            subtopic:canonical_taxonomy_nodes!questions_subtopic_id_node_fkey (
              id,
              name
            ),
            question_versions (
              id,
              question_text,
              difficulty,
              language,
              options_type,
              question_image_url,
              lifecycle_status,
              question_version_authoring (
                origin,
                import_batch_id
              ),
              mock_questions (
                mock_test_id,
                question_order
              ),
              question_options (
                id,
                option_key,
                option_text,
                option_image_url,
                order_index
              ),
              question_answers (
                correct_option_key,
                explanation_md
              )
            ),
            question_sources (
              id,
              exam_name,
              year,
              exam_date,
              shift,
              source_type
            )
          `)
          // OPS-LEAN-1 B5: only the CURRENT version is embedded - is_current - at most one per question by
          // uq_question_versions_one_current - never every superseded version with its options and answers - and only
          // the version columns the page maps. A filter on the embed and not !inner: a question without a current
          // version stays in the list and is handled below. Keep this comment free of brackets and commas: the
          // ROW-LIMIT-FIX scan reads the chain as text.
          .eq("question_versions.is_current", true)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)),

        // ADMIN-UX-11 (D5): + require_subtopic_on_publish, is_active and the category (embedded: the shared exam picker's
        // grouping without loadPickerMeta's two extra reads)
        sb.from("exams").select("id, title, slug, category, is_active, require_subtopic_on_publish, exam_categories!exams_category_id_fkey(id, name, display_order, is_internal)").order("title"),
        sb.from("exam_patterns").select("id, exam_cycle_id, name, tier_name, exam_cycles(exam_id)").order("name"),
        // TYPES-1 B6 (Class B): canonical SUBJECT / TOPIC nodes (question topic ids are canonical node ids since GAP2-3)
        sb.from("canonical_taxonomy_nodes").select("id, name, slug").eq("node_type", "SUBJECT").not("slug", "like", QA_RUN_SLUG_LIKE).order("name"), // QA-FIXTURE-EXCLUSION
        sb.from("canonical_taxonomy_nodes").select("id, subject_id:root_subject_id, name, slug").eq("node_type", "TOPIC").not("slug", "like", QA_RUN_SLUG_LIKE).order("name"),
        sb.from("mock_tests").select("id, title, slug, template_id, duration_minutes, total_questions, total_marks, status, mock_templates(exams(title, slug), exam_patterns(name))").order("title"),
        sb.from("pattern_sections").select("id, section_name, pattern_id, subject_id, exam_patterns(id, name, exam_cycles(exams(id, title, slug)))"),
        // ADMIN-UX-11 (owner D5): the ONE added read — active subtopics (for the Bank's "Set subtopic"), paged like the
        // questions (a failed or cut-short read throws). Stable order: id.
        readAllRows("admin question bank (subtopics)", (from, to) => sb
          .from("canonical_taxonomy_nodes")
          .select("id, parent_id, name")
          .eq("node_type", "SUBTOPIC")
          .eq("is_active", true)
          .not("slug", "like", QA_RUN_SLUG_LIKE) // QA-FIXTURE-EXCLUSION
          .order("id", { ascending: true })
          .range(from, to)),
      ]);

    // Build Canonical Subject -> Pattern / Exam Hierarchy Map
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const subjectHierarchyMap = new Map<string, { categoryId: string | null; categoryName: string; categorySlug: string | null; patternId: string | null; patternName: string; sectionName: string }>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (patternSectionsRes.data || []).forEach((ps) => {
      if (ps.subject_id) {
        const pat = ps.exam_patterns;
        const exam = pat?.exam_cycles?.exams;
        // EXAM-QUESTION-LINK-1: keyed by exam + subject (the same subject is a section of several exams' patterns)
        subjectHierarchyMap.set(`${exam?.id ?? ""}|${ps.subject_id}`, {
          sectionName: ps.section_name,
          patternId: pat?.id || null,
          patternName: pat?.name || "Standard Pattern",
          categoryId: exam?.id || null,
          categoryName: exam?.title || "Competitive Exam",
          categorySlug: exam?.slug || null,
        });
      }
    });

    const subjectById = new Map((subjectsRes.data || []).map((sn) => [sn.id, sn]));
    const examTitleById = new Map((examsRes.data || []).map((e) => [e.id, { title: e.title, slug: e.slug }]));
    const mockTitleById = new Map((mockTestsRes.data || []).map((m) => [m.id, m.title as string]));

    // OPS-LEAN-1 B5: a question with NO current version (a draft that was never published) shows what the page showed
    // before: its versions in version order, the first one displayed. Read only for those questions (chunked id lists,
    // paged); a failed or cut-short read throws like the main read.
    const noCurrentIds = questionsRes.filter((q) => !q.question_versions?.length).map((q) => q.id);
    const versionsWithoutCurrent = new Map<string, (typeof questionsRes)[number]["question_versions"]>();
    for (let i = 0; i < noCurrentIds.length; i += NO_CURRENT_ID_CHUNK) {
      const ids = noCurrentIds.slice(i, i + NO_CURRENT_ID_CHUNK);
      const rows = await readAllRows("admin question bank (versions of questions without a current version)", (from, to) => sb
        .from("question_versions")
        .select(`
          question_id,
          id,
          question_text,
          difficulty,
          language,
          options_type,
          question_image_url,
          lifecycle_status,
          question_version_authoring (
            origin,
            import_batch_id
          ),
          mock_questions (
            mock_test_id,
            question_order
          ),
          question_options (
            id,
            option_key,
            option_text,
            option_image_url,
            order_index
          ),
          question_answers (
            correct_option_key,
            explanation_md
          )
        `)
        .in("question_id", ids)
        .order("question_id", { ascending: true })
        .order("version_number", { ascending: true })
        .range(from, to));
      for (const { question_id, ...v } of rows) {
        const list = versionsWithoutCurrent.get(question_id) ?? [];
        list.push(v);
        versionsWithoutCurrent.set(question_id, list);
      }
    }
    for (const q of questionsRes) {
      if (!q.question_versions?.length) q.question_versions = versionsWithoutCurrent.get(q.id) ?? [];
    }

    // 2. Map Question Items
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const questions: AdminQuestionHierarchyItem[] = questionsRes.map((q) => {
      const version = q.question_versions?.[0] || {};
      const options = version.question_options || [];
      const answers = version.question_answers;
      const source = q.question_sources?.[0];
      const topic = q.topics;
      const subject = topic?.subject_id ? subjectById.get(topic.subject_id) : undefined;

      // EXAM-QUESTION-LINK-1 (decision #91): the question's OWN exam (questions.exam_id); the pattern / section come from
      // that exam's pattern section for the question's subject (never another exam's)
      const ownExam = q.exam_id ? examTitleById.get(q.exam_id) : undefined;
      const hierarchy = subject?.id && q.exam_id ? subjectHierarchyMap.get(`${q.exam_id}|${subject.id}`) : null;

      const categoryName = ownExam?.title || "Unassigned";
      const categorySlug = ownExam?.slug || null;
      const categoryId = q.exam_id || null;
      const patternName = hierarchy?.patternName || "Unassigned";
      const patternId = hierarchy?.patternId || null;

      // Check if topic is unassigned
      const isTopicUnassigned = !topic || !topic.name || topic.name === "General Topic";
      const isSectionUnassigned = !subject || !subject.name;

      const isPyq = Boolean(source?.year || source?.exam_name);
      // ADMIN-UX-11 (D5): the stage is the shown current version's; with no current version, the NEWEST version's
      // (the list is in version order; the first one stays the one displayed, as before)
      const stageVersion = q.question_versions?.[q.question_versions.length - 1];
      const authoringRaw = version.question_version_authoring;
      const authoring = Array.isArray(authoringRaw) ? authoringRaw[0] : authoringRaw;

      return {
        id: q.id,
        versionId: version.id || q.id,
        statement: version.question_text || "No statement text provided",
        difficulty: (version.difficulty || "medium").toLowerCase() as "easy" | "medium" | "hard",
        language: version.language === "hi" ? "Hindi" : "English",
        optionsType: (version.options_type || "text") as "text" | "image" | "mixed",
        imageUrl: version.question_image_url || null,
        status: (q.status || "published") as "published" | "draft" | "archived",
        createdAt: q.created_at,
        updatedAt: q.updated_at || q.created_at,
        // Hierarchy
        categoryId,
        categoryName,
        categorySlug,
        patternId,
        patternName,
        sectionId: subject?.id || null,
        sectionName: hierarchy?.sectionName || (isSectionUnassigned ? "Unassigned" : subject.name),
        topicId: topic?.id || null,
        topicName: isTopicUnassigned ? "Unassigned" : topic.name,
        // PYQ
        isPyq,
        pyqYear: source?.year || null,
        pyqSource: source?.exam_name || null,
        pyqExamDate: source?.exam_date ?? null,
        pyqShift: source?.shift ?? null,
        pyqTag: sourceTag(q.question_sources),
        timeSensitive: q.time_sensitive === true,
        // Options & Answer
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        options: options.map((opt: any) => ({
          id: opt.id,
          key: opt.option_key,
          text: opt.option_text || "",
          imageUrl: opt.option_image_url || null,
          orderIndex: opt.order_index,
        })),
        correctOptionKey: validAnswerKey(answers),
        explanationMd: answers?.explanation_md || "No detailed explanation provided.",
        // ADMIN-UX-11 (owner D5, read-only, embedded in the reads above — no per-row query)
        stage: stageVersion?.lifecycle_status ?? null,
        origin: authoring?.origin ?? null,
        batchId: authoring?.import_batch_id ?? null,
        subtopicId: q.subtopic_id ?? null,
        subtopicName: q.subtopic_id ? (q.subtopic?.name ?? null) : null,
        mockTestAssociations: (version.mock_questions || []).map((mq) => ({
          mockTestId: mq.mock_test_id,
          mockTestTitle: mockTitleById.get(mq.mock_test_id) ?? "Mock test",
          sectionName: "",
          questionOrder: mq.question_order,
        })),
      };
    });

    // 3. Extract Taxonomy Collections
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const taxonomy: AdminQuestionTaxonomy = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exams: (examsRes.data || []).map((e) => {
        const cat = Array.isArray(e.exam_categories) ? e.exam_categories[0] : e.exam_categories;
        return {
          id: e.id, title: e.title, slug: e.slug, category: e.category, requireSubtopic: e.require_subtopic_on_publish === true,
          isActive: e.is_active === true, categoryId: cat?.id ?? null, categoryName: cat?.name ?? null,
          categoryOrder: cat?.display_order ?? 0, isInternal: cat?.is_internal === true,
        };
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      patterns: (patternsRes.data || []).map((p) => ({
        id: p.id,
        examId: p.exam_cycles?.exam_id || null,
        name: p.name,
        tierName: p.tier_name,
      })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      subjects: (subjectsRes.data || []).map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      topics: (topicsRes.data || []).flatMap((t) => (t.subject_id ? [{ id: t.id, subjectId: t.subject_id, name: t.name, slug: t.slug }] : [])),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mockTests: (mockTestsRes.data || []).map((m) => ({ id: m.id, title: m.title, slug: m.slug })),
      subtopics: subtopicRows.flatMap((s) => (s.parent_id ? [{ id: s.id, topicId: s.parent_id, name: s.name }] : [])),
    };

    // 4. Calculate KPIs
    const kpis: AdminQuestionSummaryKPIs = {
      totalQuestions: questions.length,
      activeQuestions: questions.filter((q) => q.status === "published").length,
      pyqQuestions: questions.filter((q) => q.isPyq).length,
      imageQuestions: questions.filter((q) => q.imageUrl !== null || q.optionsType === "image").length,
      unassignedQuestions: questions.filter((q) => q.sectionName === "Unassigned" || q.topicName === "Unassigned").length,
      totalExams: taxonomy.exams.length,
      totalPatterns: taxonomy.patterns.length,
      totalSections: taxonomy.subjects.length,
      totalTopics: taxonomy.topics.length,
    };

    return {
      questions,
      taxonomy,
      kpis,
    };
  }

  /** null when the count could not be read (shown as "–", never a made-up 0 — R12). */
  static async getQuestionsCount(): Promise<number | null> {
    const sb = await createServerSupabaseClient();
    const { count, error } = await sb.from("questions").select("*", { count: "exact", head: true });
    return error ? null : (count ?? 0);
  }

  static async getAdminQuestions() {
    const data = await this.getAdminQuestionsWithHierarchy();
    return data.questions.map((q) => ({
      id: q.id,
      text: q.statement,
      type: q.optionsType,
      difficulty: q.difficulty.toUpperCase(),
      marks: 2,
      isPublished: q.status === "published",
      createdAt: q.createdAt,
      topicName: q.topicName,
    }));
  }

  /**
   * Admin: Mock Tests listing with Parent Pattern & Category
   */
  static async getAdminMockTests(patternFilter?: string, categoryFilter?: string) {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    // PAY-1 B2b: mock_tests read on the server; the template / exam / pattern details still through the session (their
    // own RLS unchanged), attached in the old embed shape.
    // ADMIN-UX-12 (owner D1): ADMIN ONLY — the one caller is app/(site)/admin/mock-tests/page.tsx, after requireAdminPage
    // (gated: scripts/test_admin_ux12.cjs U12-D1). Static DRAFT mocks are listed too (a new draft used to vanish from the
    // list, so it could never be published from it), with updated_at and the attempts count — counted INSIDE this one
    // query (embedded test_attempts(count), no second query, no per-row read). Read only; publishing is unchanged
    // (toggleMockTestPublishAction → fn_mock_publish). Student reads never use this function.
    const { data: mockRows, error: mockErr } = await createAdminServerSupabaseClient()
      .from("mock_tests")
      .select("id, title, slug, duration_minutes, total_questions, total_marks, status, created_at, updated_at, template_id, medium, test_attempts(count)")
      .eq("is_dynamic", false)
      .in("status", ["draft", "published"])
      .order("created_at", { ascending: false });
    if (mockErr) throw new Error("ADMIN_MOCK_TESTS_READ_FAILED"); // a failed read is a visible error, never "no mock tests"
    const tplIds = [...new Set((mockRows || []).map((m) => m.template_id))];
    const tplRes = tplIds.length
      ? await supabase.from("mock_templates").select("id, exam_id, pattern_id, exams(id, title, slug), exam_patterns(id, name)").in("id", tplIds)
      : null;
    const tplById = new Map((tplRes?.data || []).map((t) => [t.id, t]));
    const data = (mockRows || []).map(({ template_id, test_attempts, ...m }) => ({
      ...m,
      // ADMIN-UX-12: the embedded count comes back as [{ count: n }]
      attemptsCount: Number((test_attempts as unknown as Array<{ count: number }> | null)?.[0]?.count ?? 0),
      mock_templates: tplById.get(template_id) ?? null,
    }));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let list = (data || []).map((m) => {
      const template = m.mock_templates;
      const exam: { id?: string; title?: string; slug?: string } = template?.exams || {};
      const pattern: { id?: string; name?: string } = template?.exam_patterns || {};

      return {
        id: m.id,
        title: m.title,
        slug: m.slug,
        durationMinutes: m.duration_minutes,
        totalQuestions: m.total_questions || 20,
        totalMarks: m.total_marks,
        isPublished: m.status === "published",
        status: m.status || "published",
        createdAt: m.created_at,
        updatedAt: m.updated_at || m.created_at, // ADMIN-UX-12
        attemptsCount: m.attemptsCount, // ADMIN-UX-12
        categoryId: exam.id || "",
        categoryName: exam.title || "Global Exam",
        categorySlug: exam.slug || "global",
        patternId: pattern.id || "",
        patternName: pattern.name || "Standard Pattern",
        sectionsCount: 1,
        medium: m.medium === "en" || m.medium === "hi" ? (m.medium as "en" | "hi") : null, // MOCK-MEDIUM (163)
      };
    });

    if (categoryFilter && categoryFilter !== "ALL") {
      const catLower = categoryFilter.toLowerCase();
      list = list.filter((m: any) => m.categoryId === categoryFilter || m.categorySlug.toLowerCase() === catLower || m.categoryName.toLowerCase() === catLower);
    }

    if (patternFilter && patternFilter !== "ALL") {
      const patLower = patternFilter.toLowerCase();
      list = list.filter((m: any) => m.patternId === patternFilter || m.patternName.toLowerCase() === patLower);
    }

    return list;
  }

  /**
   * Admin: Descriptive Prompts listing.
   */
  static async getAdminDescriptive() {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    // TYPES-1 B6 (Class B): descriptive_prompts never existed (PGRST205); the descriptive bank is descriptive_questions.
    const { data } = await supabase
      .from("descriptive_questions")
      .select("id, title, question_text, word_limit_max, is_published, created_at")
      .order("created_at", { ascending: false });

    return (data || []).map((d) => ({
      id: d.id,
      title: d.title,
      promptText: d.question_text,
      maxWordCount: d.word_limit_max,
      isActive: d.is_published,
      createdAt: d.created_at,
    }));
  }

  /**
   * Admin: Institutes listing.
   */
  static async getAdminInstitutes() {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await supabase
      .from("institutes")
      .select("id, name, slug, is_verified, created_at") // TYPES-1 B6 (Class B): institutes has no city column (42703)
      .order("created_at", { ascending: false });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data || []).map((i) => ({
      id: i.id,
      name: i.name,
      slug: i.slug,
      city: null,
      isVerified: i.is_verified,
      createdAt: i.created_at,
    }));
  }

  /**
   * Admin: Billing & Subscription Plans listing.
   */
  static async getAdminBilling() {
    // TYPES-1 B6 (Class B): subscription_plans has plan_code / base_price_inr (code / price_inr do not exist → 42703),
    // and /admin/billing expects { plans, orders } (the old array return crashed the page on plans.length).
    const supabase = await createServerSupabaseClient();
    const [plansRes, ordersRes, refundRes, emailRes] = await Promise.all([
      supabase
        .from("subscription_plans")
        .select("id, name, plan_code, base_price_inr, duration_days, is_active, created_at")
        .order("created_at", { ascending: false }),
      supabase
        .from("payment_orders")
        .select("id, order_type, total_payable_amount, gateway, status, created_at, gateway_mode")
        .order("created_at", { ascending: false })
        .limit(200),
      // PAY-1 B4 (owner R4): captured payments Pro was NOT granted for (a second payment on a paid order, or a payment on an
      // order that can no longer be fulfilled) — recorded by fn_fulfil_pro_order; refunds happen in the Razorpay dashboard
      createAdminServerSupabaseClient()
        .from("admin_audit_logs")
        .select("id, action_type, target_id, new_value, created_at")
        .in("action_type", ["PRO_DOUBLE_CHARGE", "PRO_PAYMENT_TO_REFUND", "PRO_UNAPPLIED_PAYMENT_REFUNDED"])
        .order("created_at", { ascending: false })
        .limit(300),
      // PAY-1 B5 (owner E3): e-mails that need a look — UNKNOWN (may or may not have been sent; never retried) or FAILED with
      // no attempts left. ids and outcome only (email_events holds no address or body).
      createAdminServerSupabaseClient()
        .from("email_events")
        .select("id, kind, event_key, status, attempts, error_code, gateway_mode, created_at")
        .or("status.eq.UNKNOWN,and(status.eq.FAILED,attempts.gte.3)")
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

    const plans = (plansRes.data || []).map((b) => ({
      id: b.id,
      name: b.name,
      code: b.plan_code,
      priceInr: Number(b.base_price_inr),
      durationDays: b.duration_days,
      isActive: b.is_active,
      createdAt: b.created_at,
    }));
    const orders = (ordersRes.data || []).map((o) => ({
      id: o.id,
      orderType: o.order_type,
      amount: Number(o.total_payable_amount),
      gateway: o.gateway,
      status: o.status,
      createdAt: o.created_at,
      mode: (o.gateway_mode === "test" ? "test" : "live") as "test" | "live",
    }));
    const refundRows = refundRes.data || [];
    const refunded = new Set(refundRows.filter((a) => a.action_type === "PRO_UNAPPLIED_PAYMENT_REFUNDED").map((a) => String(((a.new_value ?? {}) as Record<string, unknown>).payment_id ?? "")));
    const toRefund = refundRows.filter((a) => a.action_type !== "PRO_UNAPPLIED_PAYMENT_REFUNDED").map((a) => {
      const v = (a.new_value ?? {}) as Record<string, unknown>;
      return {
        id: a.id,
        kind: a.action_type === "PRO_DOUBLE_CHARGE" ? ("DOUBLE_CHARGE" as const) : ("NOT_FULFILLABLE" as const),
        orderId: a.target_id,
        paymentId: typeof v.payment_id === "string" ? v.payment_id : null,
        amountPaise: typeof v.amount_paise === "number" ? v.amount_paise : null,
        mode: v.gateway_mode === "test" ? ("test" as const) : ("live" as const),
        refunded: typeof v.payment_id === "string" && refunded.has(v.payment_id),
        createdAt: a.created_at,
      };
    });
    const emailIssues = (emailRes.data || []).map((e) => ({
      id: e.id,
      kind: e.kind,
      key: e.event_key,
      status: e.status,
      attempts: e.attempts,
      errorCode: e.error_code,
      mode: (e.gateway_mode === "test" ? "test" : "live") as "test" | "live",
      createdAt: e.created_at,
    }));
    return { plans, orders, toRefund, toRefundError: !!refundRes.error, emailIssues, emailIssuesError: !!emailRes.error };
  }

  /**
   * Admin: Community Moderation Flags.
   */
  static async getAdminCommunityFlags() {
    const supabase = await createServerSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    // TYPES-1 B6 (Class B): the table is discussion_moderation_flags (target_type THREAD | MESSAGE + target_id);
    // community_moderation_flags never existed (PGRST205), so /admin/community always listed nothing.
    const { data } = await supabase
      .from("discussion_moderation_flags")
      .select("id, reason, status, created_at, target_type, target_id, reported_by_user_id")
      .order("created_at", { ascending: false });

    return (data || []).map((f) => ({
      id: f.id,
      reason: f.reason,
      status: f.status,
      createdAt: f.created_at,
      threadId: f.target_type === "THREAD" ? f.target_id : null,
      replyId: f.target_type === "MESSAGE" ? f.target_id : null,
      userId: f.reported_by_user_id,
    }));
  }

  /**
   * Admin: Get all Question Errata Reports with full question prompt, options, answer keys, and candidate details.
   */
  static async getQuestionReports(filters?: { status?: string; issueType?: string }) {
    const adminSb = createAdminServerSupabaseClient();
    let query = adminSb
      .from("question_errata_reports")
      .select("id, issue_type, description, suggested_fix, status, resolution_notes, reward_coins_granted, created_at, updated_at, reporter_user_id, question_id, question_version_id, question_versions(question_text, question_options(id, option_key, option_text), question_answers(correct_option_key, explanation_md))")
      .order("created_at", { ascending: false });

    if (filters?.status && filters.status !== "ALL") {
      query = query.eq("status", filters.status);
    }
    if (filters?.issueType && filters.issueType !== "ALL") {
      query = query.eq("issue_type", filters.issueType);
    }

    const { data, error } = await query;
    if (error || !data) {
      console.error("[AdminService.getQuestionReports] Error:", error);
      return [];
    }

    return data.map((r) => {
      const qv = r.question_versions;
      const options = (qv?.question_options || []).map((o: any) => ({
        id: o.id,
        key: o.option_key,
        text: o.option_text || o.content_text || "",
      }));
      const qa = Array.isArray(qv?.question_answers) ? qv?.question_answers[0] : qv?.question_answers;

      return {
        id: r.id,
        reporterUserId: r.reporter_user_id,
        questionId: r.question_id,
        questionVersionId: r.question_version_id,
        issueType: r.issue_type,
        description: r.description,
        suggestedFix: r.suggested_fix,
        status: r.status,
        resolutionNotes: r.resolution_notes,
        rewardCoinsGranted: r.reward_coins_granted || 0,
        createdAt: r.created_at,
        questionText: qv?.question_text || "",
        options,
        correctOptionKey: validAnswerKey(qa),
        explanation: qa?.solution_explanation_md || qa?.explanation_md || null,
      };
    });
  }

  /**
   * Admin: Update status and resolution notes of a Question Report with state-machine safety.
   */
  static async updateQuestionReportStatus(reportId: string, targetStatus: string, resolutionNotes?: string) {
    const adminSb = createAdminServerSupabaseClient();

    // Fetch current report status
    const { data: currentReport, error: fetchErr } = await (adminSb.from("question_errata_reports") as any)
      .select("id, status")
      .eq("id", reportId)
      .single();

    if (fetchErr || !currentReport) {
      console.error("[AdminService.updateQuestionReportStatus] Report not found:", fetchErr);
      return false;
    }

    const currentStatus = currentReport.status;

    // If same status, just update notes/timestamp
    if (currentStatus === targetStatus) {
      const { error } = await (adminSb.from("question_errata_reports") as any)
        .update({
          resolution_notes: resolutionNotes || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", reportId);
      return !error;
    }

    // Step through the state machine: OPEN -> UNDER_REVIEW -> VERIFIED -> RESOLVED / REJECTED
    try {
      if (currentStatus === "OPEN") {
        if (targetStatus === "UNDER_REVIEW" || targetStatus === "REJECTED") {
          const { error } = await (adminSb.from("question_errata_reports") as any)
            .update({ status: targetStatus, resolution_notes: resolutionNotes || null, updated_at: new Date().toISOString() })
            .eq("id", reportId);
          return !error;
        } else if (targetStatus === "VERIFIED") {
          // SILENT-FAIL-1: an intermediate state-machine step must succeed before the next one
          {
            const { error: stepError } = await (adminSb.from("question_errata_reports") as any).update({ status: "UNDER_REVIEW" }).eq("id", reportId);
            if (stepError) {
              reportWriteFailure({ fn: "AdminService.updateQuestionReportStatus", table: "question_errata_reports", op: "update", code: errorCode(stepError), ids: { reportId } });
              return false;
            }
          }
          const { error } = await (adminSb.from("question_errata_reports") as any)
            .update({ status: "VERIFIED", resolution_notes: resolutionNotes || null, updated_at: new Date().toISOString() })
            .eq("id", reportId);
          return !error;
        } else if (targetStatus === "RESOLVED") {
          {
            const { error: stepError } = await (adminSb.from("question_errata_reports") as any).update({ status: "UNDER_REVIEW" }).eq("id", reportId);
            if (stepError) {
              reportWriteFailure({ fn: "AdminService.updateQuestionReportStatus", table: "question_errata_reports", op: "update", code: errorCode(stepError), ids: { reportId } });
              return false;
            }
          }
          {
            const { error: stepError } = await (adminSb.from("question_errata_reports") as any).update({ status: "VERIFIED" }).eq("id", reportId);
            if (stepError) {
              reportWriteFailure({ fn: "AdminService.updateQuestionReportStatus", table: "question_errata_reports", op: "update", code: errorCode(stepError), ids: { reportId } });
              return false;
            }
          }
          const { error } = await (adminSb.from("question_errata_reports") as any)
            .update({ status: "RESOLVED", resolution_notes: resolutionNotes || null, updated_at: new Date().toISOString() })
            .eq("id", reportId);
          return !error;
        }
      } else if (currentStatus === "UNDER_REVIEW") {
        if (targetStatus === "VERIFIED" || targetStatus === "REJECTED") {
          const { error } = await (adminSb.from("question_errata_reports") as any)
            .update({ status: targetStatus, resolution_notes: resolutionNotes || null, updated_at: new Date().toISOString() })
            .eq("id", reportId);
          return !error;
        } else if (targetStatus === "RESOLVED") {
          {
            const { error: stepError } = await (adminSb.from("question_errata_reports") as any).update({ status: "VERIFIED" }).eq("id", reportId);
            if (stepError) {
              reportWriteFailure({ fn: "AdminService.updateQuestionReportStatus", table: "question_errata_reports", op: "update", code: errorCode(stepError), ids: { reportId } });
              return false;
            }
          }
          const { error } = await (adminSb.from("question_errata_reports") as any)
            .update({ status: "RESOLVED", resolution_notes: resolutionNotes || null, updated_at: new Date().toISOString() })
            .eq("id", reportId);
          return !error;
        }
      } else if (currentStatus === "VERIFIED") {
        if (targetStatus === "RESOLVED") {
          const { error } = await (adminSb.from("question_errata_reports") as any)
            .update({ status: targetStatus, resolution_notes: resolutionNotes || null, updated_at: new Date().toISOString() })
            .eq("id", reportId);
          return !error;
        }
      }

      // Direct fallback update
      const { error } = await (adminSb.from("question_errata_reports") as any)
        .update({ status: targetStatus, resolution_notes: resolutionNotes || null, updated_at: new Date().toISOString() })
        .eq("id", reportId);
      return !error;
    } catch (updateErr) {
      console.error("[AdminService.updateQuestionReportStatus] Error updating report:", updateErr);
      return false;
    }
  }
}
