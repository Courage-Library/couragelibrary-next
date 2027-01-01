import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { getOnboardingState } from "@/lib/onboarding/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { PickExamCard } from "@/components/onboarding/pick-exam-card";
import { mainExamSlug } from "@/lib/onboarding/schema";
import { isProEnabled } from "@/config/payments";
import { getProEndingSoon } from "@/lib/payments/pro-server";
import { ProEndingBanner } from "@/components/payments/pro-ending-banner";
import { loadTodayPlan } from "@/lib/study-plan/server";
import { loadLiveStreak } from "@/lib/streak/live";
import { CaTodayCard } from "@/components/current-affairs/ca-today-card";
import { EmptyState } from "@/components/student/states";
import { BigNumber, ContextLine, PlanError, PlanSection, TodayHeader, WeakTopicsSection, todayStyles as s } from "@/components/today/today-view";

export const revalidate = 0; // Dynamic server page

/**
 * UI-1 TODAY (owner D1–D9, 1 Jan 2027) — the first screen after sign-in: how far is my exam, what do I do now, where am
 * I weak. Order (mockup): header → big number → context line → Today's plan → Today's Current Affairs (hidden until a
 * story is published; desktop: the right column) → Weak topics. Removed (D7): the hero, the 4 quick-action tiles,
 * Institutional Batches (no grant, always empty) and Recent Activity — the page reads the plan and the live streak only.
 */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ ca?: string | string[] }> }) {
  // AUTH-1 2a: tri-state session first — a Supabase outage shows a retry state, never a login redirect
  const authSession = await getServerSession();
  if (authSession.state === "error") return <SessionUnavailable />;
  if (authSession.state === "none") redirect(loginRedirectPath("/dashboard"));

  const supabase = await createServerSupabaseClient();
  // ONBOARD-1 (Q4): "Pick your exam" while there is no main exam — setup not finished or "Decide later"
  // (flag off / state unknown → no card)
  const onboarding = isOnboardingEnabled() ? await getOnboardingState(supabase) : null;
  const showPickExam = onboarding !== null && onboarding.status !== null && (!onboarding.status.completed || mainExamSlug(onboarding) === null);
  // F9-B: Pro ending within 7 days (flag off → never queried)
  const [proEnding, todayPlan, streak] = await Promise.all([
    isProEnabled() ? getProEndingSoon(authSession.user.id) : Promise.resolve(null),
    // DAILY-STUDY-PLAN: fails closed ({ kind: "error" } → SectionError, never a guessed plan)
    loadTodayPlan(supabase, authSession.user.id),
    loadLiveStreak(supabase, authSession.user.id),
  ]);
  const { ca: caParam } = await searchParams;
  const plan = todayPlan.kind === "plan" ? todayPlan : null;

  return (
    <div className={s.page} data-today="">
      <h1 className={s.srOnly}>Today</h1>
      {showPickExam && <PickExamCard />}
      {proEnding && <ProEndingBanner endsAt={proEnding.endsAt} daysLeft={proEnding.daysLeft} />}
      <div className={s.grid}>
        <div className={s.head}>
          {(plan || (streak?.days ?? 0) > 0) && <TodayHeader examTitle={plan?.plan.examTitle ?? null} examCount={plan?.examCount ?? 0} streak={streak} />}
          {plan && <BigNumber plan={plan.plan} examDate={plan.examDate} />}
          {plan && <ContextLine text={plan.plan.note} />}
        </div>
        <div className={s.plan}>
          {plan && <PlanSection plan={plan.plan} />}
          {todayPlan.kind === "error" && <PlanError />}
          {todayPlan.kind === "no-exam" && !showPickExam && (
            <EmptyState title="No plan yet" when="Your daily plan appears once your main exam is open on Courage Library." action={{ href: "/settings/exams", label: "Change exam" }} headingLevel={2} />
          )}
        </div>
        <div className={s.ca}>
          {/* CA-8.3: "Today's Current Affairs" — published stories only; ?ca=<YYYY-MM-DD> shows a past day (calendar links) */}
          <CaTodayCard requested={typeof caParam === "string" ? caParam : null} />
        </div>
        {plan && (
          <div className={s.weak}>
            <WeakTopicsSection topics={plan.weakTopics} newStudent={plan.plan.mode === "new"} />
          </div>
        )}
      </div>
    </div>
  );
}
