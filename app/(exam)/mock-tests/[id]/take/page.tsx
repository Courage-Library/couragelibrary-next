import { isFeatureEnabled } from "@/config/features";
import React from "react";
import { redirect } from "next/navigation";
import { AssessmentService } from "@/services/assessment.service";
import { AdaptiveSessionService } from "@/services/adaptive/adaptive-session.service";
import { createServerSupabaseClient, createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { MockTestPlayerClient } from "./player-client";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { NoGlassZone } from "@/components/ui/no-glass-zone";
import { isRefusalCode, type StartRefusal } from "@/lib/mocks/rules";
import { loadShellProfile } from "@/lib/settings/server";
import { ExamAvatar, ExamName } from "@/components/assessment/exam-candidate";

export const revalidate = 0;

interface AttemptRow {
  id: string;
  status: string;
  started_at: string;
  submitted_at: string | null;
  test_results?: Array<{ id?: string; total_score?: number | null; score?: number | null }> | { id?: string; total_score?: number | null; score?: number | null } | null;
}

interface Props {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ reattempt?: string }>;
}

export default async function MockTestTakePage({ params, searchParams }: Props) {
  const { id } = await params;
  // MOCK-RULES 2a: "Re-attempt (practice, not ranked)" asks for a practice attempt explicitly; the database decides
  const reattempt = (await searchParams)?.reattempt === "1";
  // AUTH-1 2a: tri-state session — a Supabase outage shows a retry state, never a login redirect or data
  const authSession = await getServerSession();
  if (authSession.state === "error") return <SessionUnavailable />;
  if (authSession.state === "none") redirect(loginRedirectPath(`/mock-tests/${id}/take`));
  const user = authSession.user;
  // UI-2 D8: the candidate (avatar + own name) for the console top bar — streamed, never awaited here, never rejects
  const profile = loadShellProfile(user.id);
  const candidate = { avatar: <ExamAvatar profile={profile} />, candidateName: <ExamName profile={profile} /> };
  const supabase = await createServerSupabaseClient();

  // 1. Server-Authoritative Adaptive Detection
  // DRIFT-1c: adaptive detection reads adaptive tables that are not deployed; skip when quarantined.
  const adaptiveDetection = isFeatureEnabled("ADAPTIVE")
    ? await AdaptiveSessionService.detectAdaptiveTest(id, user.id, supabase)
    : null;

  if (adaptiveDetection?.isAdaptive) {
    const adaptiveSession = await AdaptiveSessionService.startOrResumeAdaptiveAttempt(
      {
        userId: user.id,
        identifier: id,
        overrideConfigId: adaptiveDetection.configId,
      },
      supabase
    );

    if (!adaptiveSession) {
      if (adaptiveDetection.attemptId) {
        redirect(`/mock-tests/${adaptiveDetection.attemptId}/result`);
      }
      redirect("/mock-tests");
    }

    return (
      <NoGlassZone>
        <MockTestPlayerClient session={adaptiveSession} {...candidate} />
      </NoGlassZone>
    );
  }

  // 2. Fixed Mock Engine flow (100% untouched)
  const outcome: { refusal: StartRefusal | null } = { refusal: null };
  const session = await AssessmentService.startOrResumeAttempt(id, user.id, { reattempt, outcome });

  // MOCK-RULES 2a: a start the rules refuse goes back to the mock's page with the code (a fixed list, never free text)
  if (!session && isRefusalCode(outcome.refusal)) redirect(`/mock-tests/${id}?limit=${outcome.refusal}`);

  if (!session) {
    const adminSb = createAdminServerSupabaseClient();

    // 1. If id is directly a completed attempt
    const { data: directAttempt } = await adminSb
      .from("test_attempts")
      .select("id, user_id, status, submitted_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (directAttempt) {
      redirect(`/mock-tests/${directAttempt.id}/result`);
    }

    // 2. If id is a mock_test_id, resolve today's completed attempt (for daily) or latest completed attempt
    const { data: userAttempts } = await adminSb
      .from("test_attempts")
      .select("id, started_at, status, submitted_at, test_results(id, total_score)") // TYPES-1 CLOSE (Class B): test_results has no `score` column (42703)
      .eq("mock_test_id", id)
      .eq("user_id", user.id)
      .order("started_at", { ascending: false });

    const rawAttempts = (userAttempts as unknown as AttemptRow[]) || [];
    const attemptsList = rawAttempts.filter((a) =>
      a.submitted_at !== null || ["submitted", "completed", "evaluated"].includes(a.status)
    );

    if (attemptsList.length > 0) {
      const now = new Date();
      const istDateString = now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
      const todayDateIST = new Date(istDateString).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

      const todayAttempts = attemptsList.filter((a) => {
        const attemptDateIST = new Date(a.started_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        return attemptDateIST === todayDateIST;
      });

      const pool = todayAttempts.length > 0 ? todayAttempts : attemptsList;

      pool.sort((a, b) => {
        const trA = Array.isArray(a.test_results) ? a.test_results[0] : a.test_results;
        const trB = Array.isArray(b.test_results) ? b.test_results[0] : b.test_results;
        const hasValidA = trA && ((trA.total_score !== undefined && trA.total_score !== null) || (trA.score !== undefined && trA.score !== null)) ? 1 : 0;
        const hasValidB = trB && ((trB.total_score !== undefined && trB.total_score !== null) || (trB.score !== undefined && trB.score !== null)) ? 1 : 0;
        if (hasValidA !== hasValidB) return hasValidB - hasValidA;
        const timeA = new Date(a.submitted_at || a.started_at).getTime();
        const timeB = new Date(b.submitted_at || b.started_at).getTime();
        if (timeA !== timeB) return timeB - timeA;
        return String(b.id).localeCompare(String(a.id));
      });

      const targetAttempt = pool[0];
      if (targetAttempt) {
        redirect(`/mock-tests/${targetAttempt.id}/result`);
      }
    }

    // SECTION-CHOICE-GROUP: a mock with "choose one" sections is never started from here without the student's choice
    // (startOrResumeAttempt creates no attempt without one) — back to its instructions page, where the choice is asked
    if (await AssessmentService.mockHasChoiceGroups(id)) redirect(`/mock-tests/${id}`);

    redirect("/mock-tests");
  }

  return (
    <NoGlassZone>
      <MockTestPlayerClient session={session} {...candidate} />
    </NoGlassZone>
  );
}