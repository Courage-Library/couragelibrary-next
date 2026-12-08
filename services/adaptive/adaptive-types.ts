import type { Json } from "@/types/database";

/*
 * TYPES-1:C-ADAPTIVE-TYPES — QUARANTINED. These four tables are NOT deployed (migrations 038–051 are
 * SUPERSEDED_NOT_APPLIED, DRIFT-1a/1b), so the generated public types do not contain them. The row
 * shapes below are the intended design (previous hand-written types). Re-enable precondition for ADAPTIVE:
 * deploy the tables, regenerate types (npm run db:types) and derive these from Database again.
 */
export interface AdaptiveTestConfigRow {
  created_at: string;
  difficulty_policy: Json;
  exam_id: string;
  id: string;
  is_active: boolean;
  max_questions: number;
  metadata: Json;
  min_questions: number;
  pattern_id: string | null;
  selection_policy: Json;
  slug: string;
  stopping_policy: Json;
  target_duration_minutes: number;
  test_type: string;
  title: string;
  topic_policy: Json;
  updated_at: string;
  version: number;
}
export interface AdaptiveAttemptStateRow {
  attempt_id: string;
  config_id: string;
  correct_answers_count: number;
  created_at: string;
  current_difficulty_tier: string;
  current_theta: number;
  id: string;
  incorrect_answers_count: number;
  questions_served_count: number;
  section_breakdown: Json;
  sequence_history: Json;
  standard_error: number;
  status: string;
  stopping_reason: string | null;
  topic_breakdown: Json;
  updated_at: string;
  user_id: string;
}
export interface AdaptiveQuestionDecisionRow {
  attempt_id: string;
  attempt_state_id: string;
  created_at: string;
  decision_metadata: Json;
  id: string;
  question_version_id: string;
  selection_strategy: string;
  step_number: number;
  target_difficulty: string;
  target_topic_id: string | null;
  user_id: string;
}
export interface UserAdaptiveProfileRow {
  created_at: string;
  difficulty_accuracies: Json;
  exam_id: string;
  id: string;
  last_calibrated_at: string;
  overall_confidence: number;
  overall_theta: number;
  subject_abilities: Json;
  total_adaptive_questions_answered: number;
  total_adaptive_tests_completed: number;
  updated_at: string;
  user_id: string;
}

export type DifficultyTier = "easy" | "medium" | "hard";

export type AdaptiveAttemptStatus = "in_progress" | "stopping_rule_met" | "completed" | "terminated";

export type StoppingReason =
  | "MAX_QUESTIONS_REACHED"
  | "TARGET_PRECISION_ACHIEVED"
  | "USER_SUBMITTED"
  | "TIME_EXPIRED"
  | "POOL_EXHAUSTED"
  | "TERMINATED_BY_ADMIN"
  | "TARGET_SE_ACHIEVED"
  | "DIMINISHING_INFORMATION"
  | "SYSTEM_SAFETY_STOP"
  | "ATTEMPT_EXPIRED"
  | "NO_ELIGIBLE_ITEMS";

export type StoppingReasonCode =
  | "SYSTEM_SAFETY_STOP"
  | "ATTEMPT_EXPIRED"
  | "MAX_QUESTIONS_REACHED"
  | "NO_ELIGIBLE_ITEMS"
  | "MIN_QUESTIONS_NOT_REACHED"
  | "BLUEPRINT_INCOMPLETE"
  | "TOPIC_COVERAGE_INCOMPLETE"
  | "TARGET_SE_ACHIEVED"
  | "DIMINISHING_INFORMATION"
  | "CONTINUE"
  | "USER_SUBMITTED";

export interface StoppingDecision {
  shouldStop: boolean;
  reasonCode: StoppingReasonCode;
  rationale: string;
  questionsAnswered: number;
  minQuestionsSatisfied: boolean;
  maxQuestionsReached: boolean;
  targetSESatisfied: boolean;
  blueprintSatisfied: boolean;
  topicCoverageSatisfied: boolean;
  diminishingInformation: boolean;
  evaluatedAt: string;
}

export interface PersonalizationSignals {
  is_cold_start: boolean;
  weak_area_priorities: Record<string, number>;
  mistake_question_ids: Set<string>;
  exploration_priorities: Record<string, number>;
  subject_balance_weights: Record<string, number>;
  max_personalization_influence: number;
}

// ============================================================================
// CONFIGURATION POLICIES
// ============================================================================

export interface DifficultyPolicyConfig {
  initial_difficulty?: DifficultyTier;
  step_size?: number;
  min_theta?: number;
  max_theta?: number;
  tier_thresholds?: {
    easy_max?: number;
    medium_max?: number;
  };
}

export interface TopicPolicyConfig {
  coverage_mode?: "balanced" | "blueprint_weighted" | "weakness_focused";
  max_per_topic?: number;
  topic_weights?: Record<string, number>;
  exploration_rate?: number;
}

export interface StoppingPolicyConfig {
  type?: "standard_error_or_length" | "fixed_length" | "precision_only" | "multi_criteria";
  target_se?: number;
  min_questions: number;
  max_questions: number;
  diminishing_info_threshold?: number;
  diminishing_info_window?: number;
  enforce_blueprint?: boolean;
  enforce_topic_coverage?: boolean;
  allow_early_stopping?: boolean;
}

export interface PersonalizationPolicyConfig {
  enabled?: boolean;
  max_influence?: number;
  weights?: {
    weak_area?: number;
    mistake_vault?: number;
    exploration?: number;
    subject_balance?: number;
  };
  recency_window_attempts?: number;
  cold_start_threshold_questions?: number;
  warm_start_enabled?: boolean;
}

export interface SelectionPolicyConfig {
  strategy: "max_fisher_information" | "difficulty_match" | "topic_balanced" | "weakness_reinforcement";
  exploration_rate?: number;
  exposure_control?: boolean;
  weights?: {
    difficulty_match?: number;
    topic_priority?: number;
    exploration_value?: number;
    mistake_bonus?: number;
  };
}

// ============================================================================
// RUNTIME STATE & PERFORMANCE TYPES
// ============================================================================

export interface SequenceStepRecord {
  step_number: number;
  question_version_id: string;
  question_id: string;
  topic_id: string | null;
  subject_id: string | null;
  difficulty: DifficultyTier;
  estimated_theta_before: number;
  standard_error_before: number;
  selected_option_id?: string | null;
  selected_option_key?: string | null;
  is_correct?: boolean;
  time_spent_seconds?: number;
  answered_at?: string;
  estimated_theta_after?: number;
  standard_error_after?: number;
}

export interface TopicPerformanceStat {
  topic_id: string;
  topic_name?: string;
  served_count: number;
  correct_count: number;
  incorrect_count: number;
  mastery_score: number; // 0.0 to 1.0 (Laplace smoothed)
  last_served_step?: number;
}

export interface CandidateQuestionCandidate {
  question_version_id: string;
  question_id: string;
  topic_id: string | null;
  subject_id: string | null;
  difficulty_tier: DifficultyTier;
  raw_difficulty?: string | null;
  is_in_mistake_vault?: boolean;
}

export interface RankedQuestionCandidate extends CandidateQuestionCandidate {
  total_score: number;
  score_breakdown: {
    difficulty_match_score: number;
    topic_priority_score: number;
    exploration_score: number;
    mistake_bonus: number;
    repetition_penalty: number;
  };
  explanation: string;
}

export interface ExplainableDecisionPayload {
  step_number: number;
  selected_question_version_id: string;
  selected_difficulty: DifficultyTier;
  target_difficulty: DifficultyTier;
  target_theta: number;
  current_standard_error: number;
  strategy_applied: string;
  total_candidates_evaluated: number;
  top_score: number;
  score_breakdown: {
    difficulty_match_score: number;
    topic_priority_score: number;
    exploration_score: number;
    mistake_bonus: number;
    repetition_penalty: number;
  };
  decision_rationale: string;
  alternative_candidates?: Array<{
    question_version_id: string;
    total_score: number;
    difficulty_tier: DifficultyTier;
  }>;
  evaluated_at: string;
}

// ============================================================================
// SAFE CANDIDATE QUESTION PAYLOAD (NO ANSWER LEAKAGE)
// ============================================================================

export interface SafeAdaptiveOption {
  id: string;
  option_key: string;
  option_text: string;
  option_image_url?: string | null;
  order_index: number;
}

export interface SafeAdaptiveQuestionPayload {
  step_number: number;
  total_questions_served: number;
  min_questions: number;
  max_questions: number;
  question_version_id: string;
  question_id: string;
  question_text: string;
  question_image_url?: string | null;
  options_type?: string;
  language?: string;
  options: SafeAdaptiveOption[];
  topic_id: string | null;
  subject_id: string | null;
  difficulty_tier: DifficultyTier;
  is_last_step: boolean;
  time_remaining_seconds?: number;
}

// ============================================================================
// ADAPTIVE SESSION & DETECTION INTERFACES
// ============================================================================

export interface AdaptiveDetectionResult {
  isAdaptive: boolean;
  configId?: string;
  config?: AdaptiveTestConfigRow;
  attemptId?: string;
  existingState?: AdaptiveAttemptStateRow;
  mockTestId?: string;
}

export interface ActiveAdaptiveSession {
  isAdaptive: true;
  attemptId: string;
  testId: string;
  testTitle: string;
  examId: string;
  examTitle?: string;
  startedAt: string;
  durationMinutes: number;
  remainingSeconds: number;
  adaptive: {
    stateId: string;
    configId: string;
    configSlug: string;
    configVersion: number;
    testType: string;
    status: AdaptiveAttemptStatus;
    stoppingReason?: StoppingReason | null;
    currentStep: number;
    minQuestions: number;
    maxQuestions: number;
    currentTheta: number;
    standardError: number;
    currentDifficultyTier: DifficultyTier;
    currentQuestion: SafeAdaptiveQuestionPayload | null;
    generatedSteps?: SafeAdaptiveQuestionPayload[];
    sequenceHistory: SequenceStepRecord[];
  };
}

export interface StartAdaptiveAttemptParams {
  userId: string;
  identifier: string; // attempt_id, adaptive_test_configs.id, or mock_test_id
  overrideConfigId?: string;
}

// ============================================================================
// STEP SUBMISSION CONTRACTS
// ============================================================================

export interface AdaptiveStepSubmitRequest {
  attemptId: string;
  stepNumber: number;
  selectedOptionKey?: string | null;
  timeSpentSeconds?: number;
  isMarkedForReview?: boolean;
}

export interface AdaptiveStepSubmitResponse {
  success: boolean;
  attemptId: string;
  stepNumber: number;
  isProcessed: boolean;
  isIdempotentRetry?: boolean;
  stoppingRuleMet: boolean;
  stoppingReason?: StoppingReason | null;
  currentTheta?: number;
  standardError?: number;
  currentDifficultyTier?: DifficultyTier;
  nextStepNumber?: number;
  nextQuestion?: SafeAdaptiveQuestionPayload | null;
  error?: string;
  errorCode?: AdaptiveErrorCode;
}

// ============================================================================
// ADAPTIVE ENGINE RESPONSES & ERROR TYPES
// ============================================================================

export type AdaptiveErrorCode =
  | "CONFIG_NOT_FOUND"
  | "CONFIG_INACTIVE"
  | "ATTEMPT_NOT_FOUND"
  | "ATTEMPT_ALREADY_COMPLETED"
  | "INVALID_STEP_NUMBER"
  | "STALE_STEP_SUBMISSION"
  | "STEP_STATE_STALE"
  | "STEP_ALREADY_ANSWERED"
  | "INVALID_OPTION_SELECTION"
  | "QUESTION_POOL_EXHAUSTED"
  | "QUESTION_NOT_FOUND"
  | "STOPPING_RULE_VIOLATION"
  | "UNAUTHORIZED_ATTEMPT_ACCESS"
  | "CONCURRENCY_CONFLICT"
  | "INVALID_ANSWER_PAYLOAD"
  | "PREMIUM_ACCESS_DENIED"
  | "QUOTA_EXHAUSTED"
  | "CHOICE_GROUP_UNSUPPORTED"
  | "INTERNAL_ADAPTIVE_ERROR";

export class AdaptiveEngineError extends Error {
  code: AdaptiveErrorCode;
  details?: Record<string, unknown>;

  constructor(code: AdaptiveErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "AdaptiveEngineError";
    this.code = code;
    this.details = details;
  }
}

// ============================================================================
// PHASE 4D.6: ADAPTIVE ANALYTICS & ADMIN INTELLIGENCE TYPES
// ============================================================================

export type ItemQualityFlag =
  | "LOW_SAMPLE"
  | "HIGH_EXPOSURE"
  | "UNSTABLE_RESPONSE_RATE"
  | "CALIBRATION_DRIFT"
  | "DEPRECATED"
  | "FLAGGED";

export type SystemHealthStatus = "GREEN" | "YELLOW" | "RED";

export interface AdaptiveAnalyticsFilters {
  dateRange?: "today" | "7d" | "30d" | "90d" | "all";
  startDate?: string;
  endDate?: string;
  examId?: string;
  algorithmVersion?: string;
  status?: string;
}

export interface AdaptiveItemAnalyticsFilters {
  dateRange?: "today" | "7d" | "30d" | "90d" | "all";
  startDate?: string;
  endDate?: string;
  examId?: string;
  calibrationStatus?: string;
  qualityFlag?: ItemQualityFlag | "ALL";
  search?: string;
  limit?: number;
  offset?: number;
}

export interface AdaptiveOverviewKPIs {
  totalAttempts: number;
  completedAttempts: number;
  inProgressAttempts: number;
  completionRate: number;
  avgQuestionsPerAttempt: number;
  medianQuestionsPerAttempt: number;
  avgFinalTheta: number;
  avgFinalSE: number;
  medianFinalSE: number;
  coldStartRate: number;
  stoppingDistribution: Record<string, number>;
  selectionStrategyDistribution: Record<string, number>;
  fallbackRate: number;
}

export interface CandidateIntelligenceReport {
  totalCandidates: number;
  activeCandidates: number;
  avgAttemptsPerCandidate: number;
  thetaDistribution: { range: string; count: number; percentage: number }[];
  seDistribution: { range: string; count: number; percentage: number }[];
  weakestTopics: { topicId: string; topicName: string; averageMastery: number; candidateCount: number }[];
  candidateSummaries: {
    userId: string;
    attemptsCount: number;
    currentTheta: number;
    standardError: number;
    completionRate: number;
    lastActiveAt: string;
  }[];
}

export interface CandidateAdaptiveDetail {
  userId: string;
  overallTheta: number;
  standardError: number;
  totalQuestionsAnswered: number;
  subjectMasteries: Record<string, number>;
  topicMasteries: Record<string, { mastery: number; confidence: number; totalAttempts: number; correctCount: number }>;
  attemptHistory: {
    attemptId: string;
    examTitle: string;
    startedAt: string;
    status: string;
    questionsCount: number;
    finalTheta: number;
    finalSE: number;
    stoppingReason: string | null;
  }[];
  recentMistakes: {
    questionId: string;
    topicId: string;
    timestamp: string;
  }[];
}

export interface ItemAnalyticsRow {
  questionId: string;
  questionTextSnippet?: string;
  topicId?: string;
  topicName?: string;
  staticTier: DifficultyTier;
  calibratedB: number;
  discriminationA: number;
  empiricalPValue: number;
  sampleSize: number;
  reliabilityScore: number;
  calibrationStatus: string;
  exposureCount: number;
  selectionFrequency: number;
  qualityFlags: ItemQualityFlag[];
}

export interface ItemIntelligenceReport {
  totalItems: number;
  calibratedItems: number;
  provisionalItems: number;
  uncalibratedItems: number;
  flaggedItems: number;
  deprecatedItems: number;
  itemsWithAlertsCount: number;
  items: ItemAnalyticsRow[];
}

export interface CATIntelligenceReport {
  totalDecisions: number;
  strategyBreakdown: { strategy: string; count: number; percentage: number }[];
  avgSelectedInformation: number;
  medianSelectedInformation: number;
  fallbackRate: number;
  poolConstraintBreakdown: { constraint: string; violationsEncountered: number }[];
  exposureDistribution: { range: string; count: number }[];
}

export interface AbilityIntelligenceReport {
  totalEstimations: number;
  thetaBuckets: { bucket: string; count: number; percentage: number }[];
  finalSEBuckets: { bucket: string; count: number; percentage: number }[];
  convergenceRate: number;
  avgStepDeltaTheta: number;
  avgIterationsPerStep: number;
}

export interface StoppingIntelligenceReport {
  totalStoppingEvaluations: number;
  terminalStoppingDistribution: { reason: StoppingReason; count: number; percentage: number }[];
  continuationGatesEncountered: { gate: StoppingReasonCode; count: number }[];
  earlyStoppingRate: number;
  maxQuestionsStoppingRate: number;
  targetSESatisfactionRate: number;
  avgQuestionsAtStopping: number;
}

export interface PersonalizationIntelligenceReport {
  totalPersonalizedDecisions: number;
  coldStartAttempts: number;
  warmStartAttempts: number;
  coldStartRate: number;
  weakAreaBoostsApplied: number;
  mistakeReinforcementsApplied: number;
  explorationDecisionsCount: number;
  avgPersonalizationInfluence: number;
}

export interface AlgorithmComparisonRow {
  versionSlug: string;
  algorithmType: string;
  lifecycleStatus: string;
  attemptCount: number;
  completionRate: number;
  avgQuestionsPerAttempt: number;
  avgFinalTheta: number;
  avgFinalSE: number;
  targetSEAttainmentRate: number;
  maxQuestionsHitRate: number;
  catFallbackRate: number;
  avgDurationMinutes: number;
}

export interface AlgorithmComparisonReport {
  algorithms: AlgorithmComparisonRow[];
}

export interface SystemHealthKPI {
  name: string;
  value: number;
  unit: string;
  status: SystemHealthStatus;
  threshold: string;
  description: string;
}

export interface AdaptiveHealthReport {
  overallStatus: SystemHealthStatus;
  kpis: SystemHealthKPI[];
  uncalibratedItemsCount: number;
  flaggedItemsCount: number;
  errorRateLast24h: number;
  fallbackRateLast24h: number;
  staleAttemptsCount: number;
}

export interface DataQualityDiagnostics {
  orphanStatesCount: number;
  orphanDecisionsCount: number;
  unmappedQuestionsCount: number;
  missingAnswerKeysCount: number;
  missingCalibrationRecordsCount: number;
  integrityScore: number;
  diagnosticsDetails: string[];
}

export interface AttemptStepDiagnostic {
  stepNumber: number;
  questionId: string;
  questionTextSnippet?: string;
  topicName?: string;
  targetDifficulty: string;
  selectionStrategy: string;
  decisionRationale?: string;
  itemDifficultyB: number;
  itemDiscriminationA: number;
  itemInformation: number;
  thetaBefore: number;
  thetaAfter: number;
  seBefore: number;
  seAfter: number;
  isCorrect: boolean | null;
  timeSpentSeconds?: number;
  personalizationSignals?: Record<string, unknown>;
  stoppingRuleStatus?: { shouldStop: boolean; reasonCode: string; rationale: string };
}

export interface AttemptDiagnosticsReport {
  attemptId: string;
  userId: string;
  examTitle?: string;
  status: string;
  startedAt: string;
  completedAt?: string | null;
  finalTheta: number;
  finalSE: number;
  stoppingReason?: string | null;
  stoppingRationale?: string | null;
  steps: AttemptStepDiagnostic[];
}


