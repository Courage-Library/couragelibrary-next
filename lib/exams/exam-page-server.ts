import "server-only";

/**
 * F1 (#75): data of the exam home page that is not part of the public exam read model. Every read uses the caller's
 * RLS session (anon or the student) — no service role, no writes — and never throws: a failed read degrades to the
 * signed-out / empty view. `cache` dedupes the reads across the page's Suspense boundaries within one request.
 */
import { cache } from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { accessMany } from "@/lib/access/policy";
import { getSessionState } from "@/lib/auth/session-state";
import { calculateRevisionDueState, timeSensitiveQuestionIds } from "@/services/mistake.service";
import { AssessmentService } from "@/services/assessment.service";
import { contentLanguage, mockStatuses, orderMocks, type ContentLanguage, type MockAttemptRow, type MockListItem, type MockStatus, type PatternChoiceRow } from "@/lib/exams/exam-page";
import { latestAttemptMockId, parseMedium } from "@/lib/mocks/medium";

/** Published mocks of the exam (day-window daily tests excluded), in the orderMocks order. Public data. */
export const examMocks = cache(async (examId: string): Promise<MockListItem[]> => {
  try {
    // PAY-1 B2b (145): clients lose direct reads of mock_tests — the narrow public read (published, non-dynamic, active
    // template, no QA fixtures, ≤ 60 by title; ids / titles / figures only), through the visitor's session client.
    // MOCK-MEDIUM (163): the same public read returns each mock's medium (its last column) — no service-role read
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("fn_public_exam_mocks", { p_exam_id: examId });
    if (error || !data) return [];
    // PAY-1 B3 (decision 8): "Free" badges / "next free" / order follow the admin's MOCK_TEST policy, not is_free
    const tiers = await accessMany("MOCK_TEST", data.map((m) => m.id));
    const rows = data
      .map((m) => {
        return {
          id: m.id,
          title: m.title,
          testType: m.test_type ?? null,
          questions: num(m.total_questions),
          minutes: num(m.duration_minutes),
          totalMarks: num(m.total_marks),
          isFree: tiers.get(m.id)?.tier === "FREE",
          medium: parseMedium(m.medium),
        };
      })
      .filter((m) => m.testType !== "daily_sectional");
    return orderMocks(rows); // UX-IMP-1: free first, full-length → sectional, then title, then id (stable)
  } catch {
    return [];
  }
});

export type ExamPageUser =
  | { signedIn: false }
  | { signedIn: true; following: boolean; statuses: Map<string, MockStatus>; drillsDue: boolean; latestMockId: string | null };

/** The signed-in student's view of this exam: following?, per-mock status, any mistake drill due. */
export const examPageUser = cache(async (examId: string): Promise<ExamPageUser> => {
  try {
    const supabase = await createServerSupabaseClient();
    const session = await getSessionState(supabase);
    if (session.state !== "user") return { signedIn: false };
    const uid = session.user.id;
    // EXAM-FINALIZE-1 (finalize-on-read): expired in-progress attempts are scored / abandoned before the status read
    await AssessmentService.finalizeExpiredAttempts({ userId: uid, limit: 20 });
    const mocks = await examMocks(examId);
    const [goals, attempts, vault] = await Promise.all([
      supabase.from("user_exam_goals").select("exam_id").eq("user_id", uid).eq("exam_id", examId).eq("is_active", true).limit(1),
      mocks.length
        ? supabase
            .from("test_attempts")
            .select("id, mock_test_id, status, submitted_at, started_at, test_results(total_score, max_score)")
            .eq("user_id", uid)
            .in("mock_test_id", mocks.map((m) => m.id))
            .limit(500)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from("user_mistake_vault")
        .select("question_id, lifecycle_status, total_mistakes_count, consecutive_correct_in_remediation, last_mistake_at, mastered_at")
        .eq("user_id", uid)
        .neq("lifecycle_status", "MASTERED")
        .gte("total_mistakes_count", 1) // F5: manual Memory Lock items are not mistakes
        .limit(200),
    ]);
    const rows: MockAttemptRow[] = (attempts.data ?? []).map((a) => {
      const r = Array.isArray(a.test_results) ? a.test_results[0] : a.test_results;
      return { id: a.id, mockTestId: a.mock_test_id, status: a.status, submittedAt: a.submitted_at, startedAt: a.started_at, score: num(r?.total_score), maxScore: num(r?.max_score) };
    });
    const dueRows = (vault.data ?? []).filter((v) => {
      try {
        const s = calculateRevisionDueState(v).dueState;
        return s === "DUE_NOW" || s === "DUE_REFRESH";
      } catch {
        return false;
      }
    });
    // REVIEW-STUDENT-FIXPACK F19: a time-sensitive question is never due (never drilled)
    const timeSensitive = dueRows.length ? await timeSensitiveQuestionIds(dueRows.map((v) => v.question_id)) : new Set<string>();
    const drillsDue = dueRows.some((v) => !timeSensitive.has(v.question_id));
    return {
      signedIn: true,
      following: !goals.error && (goals.data?.length ?? 0) > 0,
      statuses: mockStatuses(mocks, rows),
      drillsDue,
      // MOCK-MEDIUM (163, Q3): the mock of the latest attempt on this exam — its medium preselects the list's filter
      latestMockId: latestAttemptMockId(rows),
    };
  } catch {
    return { signedIn: false };
  }
});

/** SECTION-CHOICE-GROUP: the choice groups of the patterns' sections (public pattern data, the visitor's session client).
 *  Read apart from the candidate read model, whose reader stays byte-identical (EXAM-INTAKE-E2 L-1a). Never throws: a
 *  failed read → [] (every section shown as a normal one, as before). */
export const examPatternChoiceGroups = cache(async (patternIds: string[]): Promise<PatternChoiceRow[]> => {
  if (patternIds.length === 0) return [];
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase
      .from("pattern_sections")
      .select("pattern_id, section_order, choice_group")
      .in("pattern_id", patternIds)
      .not("choice_group", "is", null);
    if (error || !data) return [];
    return data
      .filter((r) => typeof r.choice_group === "string" && r.choice_group !== "" && num(r.section_order) !== null)
      .map((r) => ({ patternId: String(r.pattern_id), order: Number(r.section_order), choiceGroup: r.choice_group as string }));
  } catch {
    return [];
  }
});

/** The content language of the signed-in user ("en" when signed out or unknown). */
export const userContentLanguage = cache(async (): Promise<ContentLanguage> => {
  try {
    const supabase = await createServerSupabaseClient();
    const session = await getSessionState(supabase);
    if (session.state !== "user") return "en";
    const { data } = await supabase.from("user_profiles").select("language_preference").eq("id", session.user.id).maybeSingle();
    return contentLanguage(data?.language_preference);
  } catch {
    return "en";
  }
});

function num(v: unknown): number | null {
  return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
}
