/**
 * COURAGE LIBRARY — CURRENT AFFAIRS DOMAIN CONTRACTS & DTOS
 * Phase CA-2: Domain Services, Validation Gates & Import Boundary
 * Architecture Contract: Frozen v1.1.0
 */

export type CurrentAffairsCategory =
  | 'NATIONAL'
  | 'INTERNATIONAL'
  | 'ECONOMY'
  | 'DEFENCE'
  | 'SCIENCE_TECH'
  | 'ENVIRONMENT'
  | 'GOVT_SCHEMES'
  | 'SPORTS'
  | 'AWARDS_HONOURS'
  | 'PERSONS_IN_NEWS'
  | 'IMPORTANT_DAYS'
  | 'STATE_SPECIFIC';

export const ALL_CURRENT_AFFAIRS_CATEGORIES: CurrentAffairsCategory[] = [
  'NATIONAL',
  'INTERNATIONAL',
  'ECONOMY',
  'DEFENCE',
  'SCIENCE_TECH',
  'ENVIRONMENT',
  'GOVT_SCHEMES',
  'SPORTS',
  'AWARDS_HONOURS',
  'PERSONS_IN_NEWS',
  'IMPORTANT_DAYS',
  'STATE_SPECIFIC',
];

export type CurrentAffairsImportanceTier = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type CurrentAffairsStatus =
  | 'DRAFT'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'COMPILED'
  | 'PUBLISHED'
  | 'ARCHIVED';

export type CurrentAffairsSourceTier = 'TIER_1' | 'TIER_2' | 'TIER_3' | 'TIER_4';

export interface ProvenanceSourceInput {
  title: string;
  publisher: string;
  url: string;
  tier: CurrentAffairsSourceTier;
  citationContext?: string;
  retrievedAt?: string;
}

export interface TaxonomyMappingInput {
  taxonomyNodeId: string;
  isPrimary?: boolean;
  relevanceScore?: number;
}

export interface ExamMappingInput {
  examId: string;
  relevanceWeight?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  isHighYield?: boolean;
  displayPriority?: number;
}

export interface QuestionMappingInput {
  questionId: string;
  displayOrder?: number;
}

export interface LearningMappingInput {
  learningDocumentId: string;
  displayOrder?: number;
}

/**
 * Authoritative Single Canonical Import Schema for External AI / Staff Drafts
 */
export interface CurrentAffairsImportPayload {
  // Identity & Master Event
  headline: string;
  slug?: string;
  newsDate: string; // YYYY-MM-DD
  category: CurrentAffairsCategory;
  importanceTier?: CurrentAffairsImportanceTier;

  // Content & Educational Body
  summaryMd: string;
  keyTakeaways: string[];
  importantFacts?: string[];
  examRelevanceNotes?: Record<string, { focus?: string; weight?: string }>;

  // Structured Provenance
  sources: ProvenanceSourceInput[];

  // Relational Mappings
  taxonomyMappings: TaxonomyMappingInput[];
  examMappings?: ExamMappingInput[];
  questionMappings?: QuestionMappingInput[];
  learningMappings?: LearningMappingInput[];
}

/**
 * CA-PREPUBLISH (CA-STUDIO-B2): a draft save. Same fields as the import payload, but every mapping list may be left
 * out — a list that is left out keeps the stored mappings (lib/current-affairs/mapping-save.ts).
 */
export type CurrentAffairsSavePayload = Omit<CurrentAffairsImportPayload, 'taxonomyMappings'> & {
  taxonomyMappings?: TaxonomyMappingInput[];
};

export interface GateValidationReport {
  gateId: 'GATE_1_SCHEMA' | 'GATE_2_SECURITY' | 'GATE_3_PROVENANCE' | 'GATE_4_TAXONOMY' | 'GATE_5_ANTI_DUPLICATE';
  gateName: string;
  passed: boolean;
  errors: string[];
  warnings: string[];
  details?: Record<string, unknown>;
}

export interface ComprehensiveGateReport {
  passed: boolean;
  checksumSha256: string;
  normalizedPayload: CurrentAffairsImportPayload;
  gates: Record<string, GateValidationReport>;
  errors: string[];
  warnings: string[];
}

export interface CurrentAffairsFeedItem {
  id: string;
  slug: string;
  newsDate: string;
  category: CurrentAffairsCategory;
  importanceTier: CurrentAffairsImportanceTier;
  headline: string;
  summaryMd: string;
  keyTakeaways: string[];
  publishedAt: string | null;
  primaryTopicName?: string;
  sourcesCount: number;
  mappedQuestionsCount: number;
  mappedLearningUnitsCount: number;
}

export interface DailyCurrentAffairsFeed {
  date: string;
  totalArticles: number;
  articles: CurrentAffairsFeedItem[];
  hasDailyQuiz: boolean;
  dailyQuizMockId?: string | null;
}

export interface CurrentAffairsDetail {
  id: string;
  slug: string;
  newsDate: string;
  category: CurrentAffairsCategory;
  importanceTier: CurrentAffairsImportanceTier;
  status: CurrentAffairsStatus;
  publishedAt: string | null;
  versionNumber: number;
  headline: string;
  summaryMd: string;
  keyTakeaways: string[];
  importantFacts: string[];
  examRelevanceNotes: Record<string, { focus?: string; weight?: string }>;
  compiledAstJson: Record<string, unknown> | null;
  checksumSha256: string;
  sources: Array<{
    id: string;
    title: string;
    publisher: string;
    url: string;
    tier: CurrentAffairsSourceTier;
    citationContext?: string | null;
  }>;
  taxonomyMappings: Array<{
    taxonomyNodeId: string;
    nodeName: string;
    nodeSlug: string;
    isPrimary: boolean;
    relevanceScore: number;
  }>;
  examMappings: Array<{
    examId: string;
    examTitle: string;
    examSlug: string;
    relevanceWeight: string;
    isHighYield: boolean;
  }>;
  relatedLearningUnits: Array<{
    learningDocumentId: string;
    title: string;
    slug: string;
  }>;
  // PAY-1 B2b: ids + order only (no question text reaches the page)
  relatedQuestions: Array<{
    questionId: string;
    displayOrder: number;
  }>;
  relatedArticles?: Array<{
    id: string;
    slug: string;
    headline: string;
    newsDate: string;
    category: CurrentAffairsCategory;
    importanceTier: CurrentAffairsImportanceTier;
  }>;
}

export interface CurrentAffairsHubData {
  todayDate: string;
  todayFeed: DailyCurrentAffairsFeed;
  recentArticles: CurrentAffairsFeedItem[];
  categoryCounts: Record<CurrentAffairsCategory, number>;
  dailyQuiz: {
    status: DailyQuizEligibilityStatus;
    totalEligibleCount: number;
    requiredCount: number;
    shortageCount: number;
    mockTestSlug: string;
    mockTestId?: string | null;
  };
}

export interface DraftCreationResult {
  success: boolean;
  articleId: string;
  versionId: string;
  versionNumber: number;
  slug: string;
  status: CurrentAffairsStatus;
  checksumSha256: string;
  gateReport: ComprehensiveGateReport;
  error?: string;
  /**
   * CA-7.5a: stable, typed failure code (the retry policy reads this, never the error text).
   * GATE_READ_FAILED: a gate could not read the DB (retryable); never a pass.
   */
  errorCode?: 'INVALID_INPUT' | 'GATE_VALIDATION_FAILED' | 'GATE_READ_FAILED' | 'DUPLICATE' | 'PERSISTENCE_FAILED';
  /** Postgres / PostgREST code of a persistence failure, when known. */
  dbCode?: string;
  /** CA-7.5a: what happened to the rows of a failed write (see lib/current-affairs/import-cleanup.ts). */
  cleanup?: 'NOT_NEEDED' | 'REMOVED' | 'REFUSED' | 'FAILED';
}

export interface AdminCurrentAffairsDashboardStats {
  total: number;
  draft: number;
  inReview: number;
  approved: number;
  compiled: number;
  published: number;
  archived: number;
  needsChanges: number;
}

export interface AdminCurrentAffairsListItem {
  id: string;
  slug: string;
  newsDate: string;
  category: CurrentAffairsCategory;
  importanceTier: CurrentAffairsImportanceTier;
  status: CurrentAffairsStatus;
  publishedAt: string | null;
  latestVersionNumber: number;
  latestVersionId: string;
  latestVersionStatus: CurrentAffairsStatus;
  headline: string;
  summaryPreview: string;
  updatedAt: string;
  examCount: number;
  sourceCount: number;
  reviewFeedback?: string | null;
}

export interface AdminCurrentAffairsListResponse {
  items: AdminCurrentAffairsListItem[];
  totalCount: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminCurrentAffairsVersionDetail {
  id: string;
  versionNumber: number;
  status: CurrentAffairsStatus;
  headline: string;
  summaryMd: string;
  keyTakeaways: string[];
  importantFacts: string[];
  examRelevanceNotes: Record<string, { focus?: string; weight?: string }>;
  compiledAstJson: Record<string, unknown> | null;
  checksumSha256: string;
  createdBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  sources: Array<{
    id: string;
    title: string;
    publisher: string;
    url: string;
    tier: CurrentAffairsSourceTier;
    citationContext?: string | null;
  }>;
}

export interface AdminCurrentAffairsFullArticle {
  id: string;
  slug: string;
  newsDate: string;
  category: CurrentAffairsCategory;
  importanceTier: CurrentAffairsImportanceTier;
  status: CurrentAffairsStatus;
  publishedVersionId: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  versions: AdminCurrentAffairsVersionDetail[];
  activeVersion: AdminCurrentAffairsVersionDetail;
  taxonomyMappings: Array<{
    taxonomyNodeId: string;
    nodeName: string;
    nodeSlug: string;
    isPrimary: boolean;
    relevanceScore: number;
  }>;
  examMappings: Array<{
    examId: string;
    examTitle: string;
    examSlug: string;
    relevanceWeight: string;
    isHighYield: boolean;
  }>;
  learningMappings: Array<{
    learningDocumentId: string;
    title: string;
    slug: string;
  }>;
  questionMappings: Array<{
    questionId: string;
    questionText: string;
    displayOrder: number;
    /** CA-8.4: the question's bank status (draft / review / published / archived) and its version's lifecycle */
    questionStatus?: string | null;
    lifecycleStatus?: string | null;
  }>;
}

export interface VersionDiffResult {
  v1Number: number;
  v2Number: number;
  headlineChanged: boolean;
  headline: { from: string; to: string };
  summaryChanged: boolean;
  summary: { from: string; to: string };
  keyTakeawaysDiff: { added: string[]; removed: string[]; unchanged: string[] };
  importantFactsDiff: { added: string[]; removed: string[]; unchanged: string[] };
  sourcesDiff: {
    added: Array<{ title: string; url: string }>;
    removed: Array<{ title: string; url: string }>;
  };
}

// ============================================================================
// CA-4: QUESTION BANK INTEGRATION & DAILY CURRENT AFFAIRS QUIZ TYPES
// ============================================================================

export type DailyQuizEligibilityStatus =
  | 'READY'
  | 'SHORTAGE_BLOCKED'
  | 'ALREADY_PUBLISHED'
  | 'DRAFT_EXISTS'
  /** CA-8.4 (D7): a read failed or was cut short — never shown as a shortage */
  | 'READ_FAILED';

export interface DailyQuizQuestionPreview {
  questionId: string;
  questionVersionId: string;
  questionText: string;
  optionsCount: number;
  correctOptionKey: string;
  articleId: string;
  articleHeadline: string;
  newsDate: string;
  category: CurrentAffairsCategory;
  isSameDay: boolean;
  displayOrder: number;
  topicName?: string | null;
  topicSlug?: string | null;
  learningDocumentId?: string | null;
}

export interface DailyQuizEligibilityReport {
  date: string;
  weekStartDate: string;
  weekEndDate: string;
  status: DailyQuizEligibilityStatus;
  requiredCount: number;
  totalEligibleCount: number;
  sameDayCount: number;
  sameWeekCount: number;
  shortageCount: number;
  questions: DailyQuizQuestionPreview[];
  existingMockTestId?: string | null;
  existingMockStatus?: string | null;
  /** CA-8.4 (D7): set with status READ_FAILED — the stage and DB code only, never DB text */
  readError?: string;
}

export interface DailyQuizGenerationResult {
  success: boolean;
  mockTestId?: string;
  slug?: string;
  title?: string;
  totalQuestions?: number;
  status?: string;
  isExisting?: boolean;
  error?: string;
  shortageReport?: DailyQuizEligibilityReport;
}

// ============================================================================
// CA-7: EXTERNAL NEWS FEED ADAPTER DTOs & CONTRACTS
// ============================================================================

export interface ExternalNewsFeedItem {
  id?: string;
  title: string;
  summary: string[];
  image?: string;
  link: string;
  primaryCategory: string;
  secondaryCategories?: string[];
  importance?: number;
  examTags?: string[];
  source: string;
  feedName?: string;
  date: string;
}

export interface FeedAdapterTransformResult {
  success: boolean;
  payload?: CurrentAffairsImportPayload;
  externalId?: string;
  errors: string[];
  warnings: string[];
}

// ============================================================================
// CA-7.4 & CA-7.5: CONTROLLED PRODUCTION SYNCHRONIZATION & OPERATIONAL RESILIENCE
// ============================================================================

/** CA-7.5a: the typed classes of lib/current-affairs/sync-retry.ts (the only classifier). */
export type ProductionSyncErrorCategory = import('@/lib/current-affairs/sync-retry').SyncErrorClass;

export type ProductionSyncRunStatus =
  | 'RUNNING'
  | 'COMPLETED'
  | 'PARTIAL_FAILURE'
  | 'FAILED'
  | 'ABORTED';

export type ProductionSyncArticleOutcome =
  | 'DRAFT_CREATED'
  | 'DRY_RUN_PASSED'
  | 'DUPLICATE_SKIPPED'
  | 'VALIDATION_REJECTED'
  | 'FAILED'
  | 'SKIPPED';

export type ProductionSyncAuditEvent =
  | 'SYNC_STARTED'
  | 'SYNC_COMPLETED'
  | 'SYNC_PARTIAL_FAILURE'
  | 'SYNC_FAILED'
  | 'ARTICLE_IMPORTED'
  | 'ARTICLE_DUPLICATE'
  | 'ARTICLE_REJECTED'
  | 'ARTICLE_RETRY'
  | 'ARTICLE_RECOVERED'
  | 'ARTICLE_FAILED'
  | 'RUN_ABORTED';

export interface ProductionSyncAuditLog {
  eventId: string;
  runId: string;
  event: ProductionSyncAuditEvent;
  timestamp: string;
  articleId?: string;
  externalId?: string;
  headline?: string;
  outcome?: ProductionSyncArticleOutcome;
  errorCategory?: ProductionSyncErrorCategory;
  message?: string;
  details?: Record<string, unknown>;
}

/** Per run only (CA-7.5a: no process-wide counters — on Workers they would mean nothing). */
export interface ProductionSyncMetrics {
  inspectedCount: number;
  importedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  failedCount: number;
  retryCount: number;
  recoveredCount: number;
  gate1Failures: number;
  gate2Failures: number;
  gate3Failures: number;
  gate4Failures: number;
  gate5Duplicates: number;
  gateReadFailures: number;
  authFailures: number;
  rateLimits: number;
  timeouts: number;
  sleptMs: number;
}

/**
 * CA-7.5a: what GET /api/admin/current-affairs/sync-status answers (counts and states only: no host, key, URL,
 * headline or id). The run log (last successful run, rejects by gate) arrives with 7.5b's tables.
 */
export interface ProductionSyncHealthStatus {
  status: 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY';
  /** NOT_CHECKED: no reader was given (never reported as connected). */
  database: 'CONNECTED' | 'UNREACHABLE' | 'NOT_CHECKED';
  /**
   * Owner decision D6 (28 Dec 2026): the machine import key stays unset, so the Bearer path of the import route is
   * closed and NOT_USED is the expected, healthy state. AVAILABLE: one of the two route keys is set.
   */
  ingestionGateway: 'AVAILABLE' | 'NOT_USED';
  validationEngine: 'OPERATIONAL';
  scheduledSync: {
    /** The Worker switch CA_SYNC_ENABLED (owner-only, OFF by default). */
    switchOn: boolean;
    /** False until 7.5b ships the scheduled route. */
    built: boolean;
  };
  /**
   * Articles in DRAFT with no author (created_by IS NULL): machine imports — and, rarely, drafts whose author account
   * was deleted (ON DELETE SET NULL). 7.5b's item log identifies machine drafts exactly. null: the read failed.
   */
  authorlessDrafts: { count: number; lastCreatedAt: string | null } | null;
  /** CA-8.1: health from the run log (migration 195); null when the reader has none or it could not be read. */
  runLog: import('@/lib/current-affairs/sync-log').CaSyncRunLogHealth | null;
  /** Stable warning codes, e.g. SWITCH_ON_BEFORE_ROUTE, DRAFT_READ_FAILED, DB_NOT_CHECKED, RUN_LOG_READ_FAILED. */
  warnings: string[];
  timestamp: string;
}

export interface ProductionSyncOptions {
  dryRun?: boolean;
  maxArticles?: number; // Bounded to <= 5
  authorUserId?: string | null;
  taxonomyNodeMap?: Record<string, string>;
  examIdMap?: Record<string, string>;
  defaultTaxonomyNodeId?: string;
  /** CA-8.1 D-CAT: the scheduled feed's fixed category allow-list (unknown → rejected at the adapter) */
  categoryAllowList?: Readonly<Record<string, CurrentAffairsCategory>>;
  isHistoricalMigration?: boolean;
  maxBatchCap?: number;
}

export interface ProductionSyncArticleResult {
  externalId?: string;
  sourcePath?: string;
  headline: string;
  source: string;
  date: string;
  category: string;
  normalizedCategory?: CurrentAffairsCategory;
  outcome: ProductionSyncArticleOutcome;
  errorCategory?: ProductionSyncErrorCategory;
  error?: string;
  checksumSha256?: string;
  createdArticleId?: string;
  createdVersionId?: string;
  retryAttempts?: number;
  isRecovered?: boolean;
  gateReport?: ComprehensiveGateReport;
}

export interface ProductionSyncReport {
  runId: string;
  status: ProductionSyncRunStatus;
  startTime: string;
  endTime: string;
  durationMs: number;
  dryRun: boolean;
  requestedLimit: number;
  concurrency: number;
  targetEnvironment: {
    isIdentified: boolean;
    provider: string;
    databaseName: string;
    sslEnabled: boolean;
  };
  inspectedCount: number;
  importedDraftCount: number;
  duplicateCount: number;
  rejectedCount: number;
  failedCount: number;
  /** CA-7.5a: the class that stopped an ABORTED run (AUTHENTICATION / AUTHORIZATION / CONFIGURATION). */
  abortCode?: string;
  metrics: ProductionSyncMetrics;
  auditLogs: ProductionSyncAuditLog[];
  results: ProductionSyncArticleResult[];
}

// ============================================================================
// CA-7.6: HISTORICAL CURRENT AFFAIRS MIGRATION DTOs
// ============================================================================

export interface HistoricalMigrationInventory {
  totalArticles: number;
  earliestDate: string;
  latestDate: string;
  byYear: Record<string, number>;
  byMonth: Record<string, number>;
  byCategory: Record<string, number>;
  bySource: Record<string, number>;
  byExam: Record<string, number>;
  validHttpsCount: number;
  missingSourceCount: number;
  missingDateCount: number;
  missingSummaryCount: number;
  unknownCategoryCount: number;
  duplicateHeadlineCount: number;
  sourceTierDistribution: {
    TIER_1: number;
    TIER_2: number;
    TIER_3: number;
    TIER_4: number;
  };
  assessmentVerdict:
    | 'APPROVED_FOR_BOUNDED_MIGRATION'
    | 'NO_MIGRATION_REQUIRED'
    | 'REQUIRES_PRODUCT_DECISION';
  justification: string;
}

export interface HistoricalMigrationOptions {
  fromDate?: string; // YYYY-MM-DD
  toDate?: string; // YYYY-MM-DD
  maxArticlesPerBatch?: number; // Default: 25, bounded
  dryRun?: boolean; // Default: true for safety
  authorUserId?: string | null;
  taxonomyNodeMap?: Record<string, string>;
  examIdMap?: Record<string, string>;
  defaultTaxonomyNodeId?: string;
}

export interface HistoricalMigrationReport {
  migrationRunId: string;
  timestamp: string;
  dryRun: boolean;
  dateWindow: {
    from: string;
    to: string;
  };
  totalCorpusSize: number;
  eligibleCount: number;
  importedDraftCount: number;
  duplicateCount: number;
  rejectedCount: number;
  failedCount: number;
  batchesProcessed: number;
  batchReports: ProductionSyncReport[];
  durationMs: number;
  inventory: HistoricalMigrationInventory;
}




