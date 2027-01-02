import React from "react";
import Link from "next/link";
import { AssessmentService } from "@/services/assessment.service";
import { ResultView } from "@/components/assessment/result-view";
import { UnsentAnswersNotice } from "@/components/assessment/unsent-answers-notice";
import { Container } from "@/components/ui/legacy/container";
import { Card } from "@/components/ui/legacy/card";
import { Button } from "@/components/ui/legacy/button";
import { AlertCircle, ArrowLeft, Clock } from "lucide-react";
import { NoGlassZone } from "@/components/ui/no-glass-zone";
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { MockAttemptsPanel } from "@/components/assessment/mock-rule-box";
import { MockRulesService } from "@/services/mock-rules.service";
import { isRefusalCode } from "@/lib/mocks/rules";
import { isPaymentsEnabled } from "@/config/payments";
import { isCoinsEnabled } from "@/lib/coins/flag";
import { initialReview } from "@/lib/assessment/review-filter";

export const revalidate = 0;

const reviewStart = (v: ReturnType<typeof initialReview>) => ({ initialFilter: v.filter, initialQ: v.q });

interface Props {
  params: Promise<{ id: string }>;
  /** UI-3: the answer review's first view (?filter=&q=) — read on the server, never a client search-params hook */
  searchParams: Promise<{ filter?: string | string[]; q?: string | string[] }>;
}

export default async function MockTestResultPage({ params, searchParams }: Props) {
  const { id } = await params;
  // RESULT-SEC-1 (same guard as /take): tri-state session — signed out → sign in; a Supabase outage → retry state, never
  // data. The loader then reads ONLY the signed-in user's own attempt (session client + owner check, no service role).
  const authSession = await getServerSession();
  if (authSession.state === "error") return <SessionUnavailable />;
  if (authSession.state === "none") redirect(loginRedirectPath(`/mock-tests/${id}/result`));
  const viewerId = authSession.user.id;
  const data = await AssessmentService.getTestResult(id, viewerId);

  if (!data) {
    const attemptStatus = await AssessmentService.getAttemptSubmissionStatus(id, viewerId);
    const isSubmitted = attemptStatus?.isSubmitted;

    if (isSubmitted) {
      return (
        <div className="min-h-[calc(100vh-4rem)] bg-slate-50/60 py-12 flex items-center">
          <Container className="max-w-xl">
            <Card className="p-8 text-center bg-white border border-blue-200/80 rounded-3xl shadow-sm space-y-5">
              <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto border border-blue-200">
                <Clock aria-hidden="true" className="w-6 h-6" />
              </div>

              <div className="space-y-2">
                <h1 className="text-xl font-black text-slate-900 tracking-tight">
                  Your test has been submitted
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed">
                  Your test has been submitted. Your result is being prepared.
                </p>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                <Link href="/mock-tests" className="w-full sm:w-auto">
                  <Button variant="default" className="w-full bg-primary-700 hover:bg-primary-800 text-white font-bold text-xs rounded-xl shadow-xs">
                    <ArrowLeft className="w-3.5 h-3.5 mr-1.5" />
                    Mock tests
                  </Button>
                </Link>
              </div>
            </Card>
          </Container>
        </div>
      );
    }

    return (
      <div className="min-h-[calc(100vh-4rem)] bg-slate-50/60 py-12 flex items-center">
        <Container className="max-w-xl">
          <Card className="p-8 text-center bg-white border border-slate-200/80 rounded-3xl shadow-sm space-y-5">
            <div className="w-12 h-12 bg-accent-50 text-accent-700 rounded-2xl flex items-center justify-center mx-auto border border-accent-200">
              <AlertCircle className="w-6 h-6" />
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-black text-slate-900 tracking-tight">
                Evaluation Not Available
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed">
                We couldn&apos;t find a completed evaluation or score report for this mock test attempt.
                The attempt may still be in progress, unsubmitted, or expired.
              </p>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link href="/mock-tests" className="w-full sm:w-auto">
                <Button variant="default" className="w-full bg-primary-700 hover:bg-primary-800 text-white font-bold text-xs rounded-xl shadow-xs">
                  <ArrowLeft className="w-3.5 h-3.5 mr-1.5" />
                  Mock tests
                </Button>
              </Link>
            </div>
          </Card>
        </Container>
      </div>
    );
  }

  // MOCK-RULES 2a (mockup tab 2): the re-attempt control (or the plain Pro note) and the student's attempts of this mock
  const mockId = data.test.id;
  const [attempts, decision, hasGroups] = await Promise.all([
    MockRulesService.myAttempts(viewerId, mockId),
    MockRulesService.decision(viewerId, mockId),
    AssessmentService.mockHasChoiceGroups(mockId),
  ]);
  const reattemptHref = decision === "PRACTICE" ? (hasGroups ? `/mock-tests/${mockId}?reattempt=1` : `/mock-tests/${mockId}/take?reattempt=1`) : null;
  const lock = decision && isRefusalCode(decision) && decision !== "REFUSED_ONE_ATTEMPT" && decision !== "MOCK_OCCURRENCE_ALREADY_SUBMITTED" ? decision : null;
  const attemptsSlot = attempts && attempts.length > 0 ? (
    <MockAttemptsPanel attempts={attempts} currentId={id} reattemptHref={reattemptHref} lock={lock} paymentsOpen={isPaymentsEnabled()} />
  ) : null;

  return (
    <NoGlassZone>
      {/* RESIL-MOCK R7: answers not received by the server before the time limit — named, not counted */}
      <UnsentAnswersNotice attemptId={id} />
      {/* UI-3: the result is server-rendered; only the answer review runs in the browser (cap 147,968 B, no raise) */}
      <ResultView data={data} attempts={attemptsSlot} coinsEnabled={isCoinsEnabled()} {...reviewStart(initialReview(data.reviewQuestions, (await searchParams) ?? {}))} />
    </NoGlassZone>
  );
}