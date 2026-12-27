import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AssessmentService } from "@/services/assessment.service";
import { Container } from "@/components/ui/legacy/container";
import { Card, CardHeader, CardDescription, CardContent, CardFooter } from "@/components/ui/legacy/card";
import { Badge } from "@/components/ui/legacy/badge";
import { Button } from "@/components/ui/legacy/button";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ShieldAlert, CheckCircle2, ArrowLeft, Eye } from "lucide-react";
import { StartTestActionButton } from "@/components/assessment/start-test-action-button";
import { startMockWithChoiceAction } from "./actions";
import { MEDIUM_LABEL } from "@/lib/mocks/medium";
import { Badge as TierBadge } from "@/components/ui/badge";
import { MockLockBox, ReattemptControl } from "@/components/assessment/mock-rule-box";
import { MockRulesService } from "@/services/mock-rules.service";
import { cardTag, isRefusalCode, refusalFromParam, type AttemptDecision, type RefusalCode } from "@/lib/mocks/rules";
import { isPaymentsEnabled } from "@/config/payments";

interface Props {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ choice?: string; limit?: string; reattempt?: string }>;
}

interface AttemptRow {
  id: string;
  status: string;
  started_at: string;
  submitted_at: string | null;
  test_results?: Array<{ id?: string; total_score?: number | null; score?: number | null }> | { id?: string; total_score?: number | null; score?: number | null } | null;
}

export default async function MockTestInstructionsPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const choiceRefused = sp.choice === "refused";
  const [data, supabase] = await Promise.all([
    AssessmentService.getMockTestInstructions(id),
    createServerSupabaseClient(),
  ]);

  if (!data) {
    notFound();
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let userAttempt: { id: string; status: string } | null = null;
  // EXAM-FINALIZE-1 (finalize-on-read): an expired attempt is never offered as "resume"
  if (user) await AssessmentService.finalizeExpiredAttempts({ userId: user.id, limit: 20 });
  if (user) {
    const { data: attempts } = await supabase
      .from("test_attempts")
      .select("id, status, started_at, submitted_at, test_results(id, total_score)") // TYPES-1 CLOSE (Class B): test_results has no `score` column (42703)
      .eq("mock_test_id", id)
      .eq("user_id", user.id)
      .order("started_at", { ascending: false });

    const attemptsList = (attempts as unknown as AttemptRow[]) || [];
    // Priority 1: Submitted attempt strictly dominates
    const submittedAttempts = attemptsList.filter((a) =>
      a.submitted_at !== null || ["submitted", "completed", "evaluated"].includes(a.status)
    );

    if (submittedAttempts.length > 0) {
      submittedAttempts.sort((a, b) => {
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
      userAttempt = { id: submittedAttempts[0].id, status: submittedAttempts[0].status };
    } else {
      // Priority 2: In-Progress attempt
      const inProg = attemptsList.find((a) => a.status === "in_progress" && a.submitted_at === null);
      if (inProg) {
        userAttempt = { id: inProg.id, status: inProg.status };
      }
    }
  }

  const isCompleted = userAttempt ? ["submitted", "completed", "evaluated"].includes(userAttempt.status) : false;
  const isInProgress = userAttempt ? userAttempt.status === "in_progress" : false;
  // MOCK-RULES 2a: what the database would answer to a start now (a new attempt, or after a submitted one a re-attempt);
  // a refused start sent back from the take page carries its code (?limit=, a fixed list)
  const decision: AttemptDecision | null = user && !isInProgress ? await MockRulesService.decision(user.id, id) : null;
  const refused: RefusalCode | null = refusalFromParam(sp.limit) ?? (decision && isRefusalCode(decision) ? decision : null);
  const lockFor = !isInProgress && refused ? refused : null;
  const startLocked = Boolean(lockFor) && !isCompleted;
  const reattemptAsked = sp.reattempt === "1" && isCompleted && decision === "PRACTICE";
  const lockExtras = lockFor === "REFUSED_SERIES_PRO" ? { seriesCount: await MockRulesService.seriesCount(id) }
    : lockFor === "REFUSED_PYQ_LIMIT" && user ? { taken: await MockRulesService.takenPyqTitle(user.id, id) } : {};
  const paymentsOpen = isPaymentsEnabled();
  // SECTION-CHOICE-GROUP: "choose one" groups are asked at EVERY start (the last choice preselected); a resume keeps the
  // attempt's own choice
  const groups = data.choice.groups;
  const askChoice = groups.length > 0 && (reattemptAsked || (!isCompleted && !isInProgress && !startLocked)) && data.availability.startable;
  const groupLabel = new Map(groups.map((g) => [g.key, g.label]));
  const unavailable = new Set(groups.flatMap((g) => g.members.filter((m) => !m.available).map((m) => m.id)));

  return (
    <div className="py-10 bg-slate-50/50 min-h-[calc(100vh-4rem)]">
      <Container className="max-w-3xl space-y-6">
        <Link
          href="/mock-tests"
          className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-fg-secondary hover:text-fg transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Mock Tests
        </Link>

        <Card className="border-slate-200/90 shadow-md">
          <CardHeader className="space-y-2 border-b border-slate-100 pb-6">
            <div className="flex items-center gap-2">
              <Badge variant="indigo" className="text-xs">
                {data.exam.category}
              </Badge>
              <span className="text-xs text-slate-500 font-semibold">{data.exam.title}</span>
              {/* MOCK-MEDIUM (163): the paper's language, as a label */}
              {data.test.medium && (
                <Badge variant="outline" className="text-xs" data-mock-medium={data.test.medium}>
                  {MEDIUM_LABEL[data.test.medium]}
                </Badge>
              )}
              {/* MOCK-RULES 2a (mockup tab 1): Free = this student may start it; Pro = a Free limit refuses it */}
              {decision && !isCompleted ? <TierBadge tone={cardTag(decision) === "Pro" ? "pro" : "free"} data-mock-tag={cardTag(decision)} /> : null}
            </div>
            <h1 className="text-h2 font-bold text-fg">{data.test.title}</h1>
            <CardDescription className="text-xs text-slate-500">
              Exam-pattern mock &bull; Read the instructions before you start
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-6 pt-6">
            {/* Key Test Stats */}
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-100">
                <span className="text-xl font-black text-blue-900 block">{data.test.durationMinutes}m</span>
                <span className="text-xs text-blue-700 font-semibold">Total Duration</span>
              </div>
              <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-100">
                <span className="text-xl font-black text-indigo-900 block">{data.test.totalQuestions}</span>
                <span className="text-xs text-indigo-700 font-semibold">Questions</span>
              </div>
              <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-100">
                <span className="text-xl font-black text-emerald-900 block">{data.test.totalMarks}</span>
                <span className="text-xs text-emerald-700 font-semibold">Total Marks</span>
              </div>
            </div>

            {/* Section Breakdown */}
            {data.sections.length > 0 && (
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider font-mono">
                  Section Blueprint &amp; Marking Scheme
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
                  {data.sections.map((sec) => (
                    <div key={sec.id} className="p-3.5 bg-white flex items-center justify-between" data-choice-group={sec.choiceGroup ?? undefined}>
                      <span className="font-bold text-slate-800">
                        {sec.name}
                        {sec.choiceGroup ? (
                          <span className="ml-2 font-medium text-slate-600">
                            (choose one: {groupLabel.get(sec.choiceGroup)}){unavailable.has(sec.id) ? " · not available yet" : ""}
                          </span>
                        ) : null}
                      </span>
                      <div className="flex items-center gap-4 text-slate-600">
                        <span>{sec.numQuestions} Qs</span>
                        <span className="text-emerald-700 font-semibold">+{sec.marksPerQuestion}</span>
                        <span className="text-red-700 font-semibold">-{sec.negativeMark}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* General Instructions */}
            <div className="space-y-2.5">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider font-mono">
                Important Test Rules
              </h4>
              <ul className="space-y-2 text-xs text-slate-600 leading-relaxed">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>The timer starts as soon as you click &quot;Start Test&quot;.</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>Answers are automatically saved to your account in real time.</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>You can navigate freely between sections and questions using the Question Palette.</span>
                </li>
                <li className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-accent-700 shrink-0 mt-0.5" />
                  <span>The test will automatically auto-submit when the countdown timer reaches 00:00.</span>
                </li>
              </ul>
            </div>

            {askChoice && (
              <form id="mock-choice-form" action={startMockWithChoiceAction} className="space-y-3" data-mock-choice="">
                <input type="hidden" name="testId" value={data.test.id} />
                {reattemptAsked ? <input type="hidden" name="reattempt" value="1" /> : null}
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider font-mono">Choose your sections</h4>
                {choiceRefused && (
                  <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">
                    Choose one available section of each group, then start again.
                  </p>
                )}
                {groups.map((g) => (
                  <fieldset key={g.key} className="rounded-xl border border-slate-200 p-3.5">
                    <legend className="px-1 text-[13px] font-bold text-slate-800">{g.label}: you take one</legend>
                    <div className="mt-1 flex flex-col gap-2">
                      {g.members.map((m) => (
                        <label key={m.id} className={`flex min-h-11 items-center gap-2 text-[13px] ${m.available ? "text-slate-800" : "text-slate-400"}`}>
                          <input type="radio" name={`choice:${g.key}`} value={m.id} required disabled={!m.available} defaultChecked={data.choice.preselected[g.key] === m.id} />
                          <span>
                            {m.name}
                            {m.available ? "" : " (not available yet)"}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </form>
            )}
          </CardContent>

          {/* MOCK-RULES 2a: on a phone the footer stacks — a lock message goes full width above "Back to mock tests" (column-reverse; classes already in the root CSS) */}
          <CardFooter className="flex flex-col-reverse items-start gap-3 pt-6 border-t border-slate-100 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <Link href="/mock-tests" prefetch={false} className="inline-flex">
              <Button variant="outline" size="md">
                Back to mock tests
              </Button>
            </Link>
            {/* MOCK-RULES 2a: a re-attempt with choice groups goes on to the choice form below (its own start button) */}
            {isCompleted && userAttempt && !reattemptAsked ? (
              <div className="flex w-full flex-col items-end gap-3 sm:w-auto">
                <Link href={`/mock-tests/${userAttempt.id}/result`} prefetch={false}>
                  <Button variant="default" size="lg" className="bg-success-700 hover:bg-success-800 font-bold px-8 shadow-sm text-white">
                    <Eye className="w-4 h-4 mr-2" />
                    View Completed Result
                  </Button>
                </Link>
                {/* MOCK-RULES 2a (mockup tab 2): a practice re-attempt, or the plain Pro note */}
                {decision === "PRACTICE" && data.availability.startable ? (
                  <ReattemptControl href={groups.length > 0 ? `/mock-tests/${data.test.id}?reattempt=1` : `/mock-tests/${data.test.id}/take?reattempt=1`} className="items-end text-right" />
                ) : lockFor ? (
                  <MockLockBox code={lockFor} paymentsOpen={paymentsOpen} className="w-full max-w-sm" />
                ) : null}
              </div>
            ) : isInProgress ? (
              <StartTestActionButton
                testId={data.test.id}
                isResume
                size="lg"
                className="px-8 shadow-sm font-bold text-sm"
                label="Continue Test"
              />
            ) : !data.availability.startable ? (
              // MOCK-SAFETY-1: no Start on a mock that is not published and fully built — a clear message instead
              <p role="status" data-mock-unavailable className="max-w-sm text-right text-[13px] font-medium text-slate-600">
                {data.availability.message || "This mock test is not available right now."}
              </p>
            ) : startLocked && lockFor ? (
              <MockLockBox code={lockFor} paymentsOpen={paymentsOpen} {...lockExtras} className="w-full max-w-sm" />
            ) : askChoice ? (
              <Button type="submit" form="mock-choice-form" variant="default" size="lg" className="px-8 shadow-sm font-bold text-sm bg-primary-700 hover:bg-primary-800 text-white">
                I Agree &amp; Start Test
              </Button>
            ) : (
              <StartTestActionButton
                testId={data.test.id}
                size="lg"
                className="px-8 shadow-sm font-bold text-sm"
                label="I Agree & Start Test"
              />
            )}
          </CardFooter>
        </Card>
      </Container>
    </div>
  );
}