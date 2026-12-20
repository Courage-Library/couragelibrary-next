import React from "react";
import { isFeatureEnabled } from "@/config/features";
import { redirect } from "next/navigation";
import { DashboardService } from "@/services/dashboard.service";
import { Container } from "@/components/ui/legacy/container";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/legacy/card";
import { Badge } from "@/components/ui/legacy/badge";
import { GlassChip } from "@/components/ui/glass";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { getOnboardingState } from "@/lib/onboarding/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { PickExamCard } from "@/components/onboarding/pick-exam-card";
import { mainExamSlug } from "@/lib/onboarding/schema";
import {
  Flame,
  Coins,
  Clock,
  GraduationCap,
} from "lucide-react";
import { QuickActionCards } from "@/components/dashboard/quick-action-cards";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { isProEnabled } from "@/config/payments";
import { isCoinsEnabled } from "@/lib/coins/flag";
import { getProEndingSoon } from "@/lib/payments/pro-server";
import { ProEndingBanner } from "@/components/payments/pro-ending-banner";
import { NextStepCard } from "@/components/learning/next-step-card";
import { getNextStep } from "@/services/learning/next-step.service";

export const revalidate = 0; // Dynamic server page

export default async function DashboardPage() {
  // AUTH-1 2a: tri-state session first — a Supabase outage shows a retry state, never a login redirect
  const authSession = await getServerSession();
  if (authSession.state === "error") return <SessionUnavailable />;
  if (authSession.state === "none") redirect(loginRedirectPath("/dashboard"));

  const data = await DashboardService.getStudentDashboardData();
  // ONBOARD-1 (Q4): "Pick your exam" while there is no main exam — setup not finished or "Decide later"
  // (flag off / state unknown → no card)
  const onboarding = isOnboardingEnabled() ? await getOnboardingState(await createServerSupabaseClient()) : null;
  const showPickExam = onboarding !== null && onboarding.status !== null && (!onboarding.status.completed || mainExamSlug(onboarding) === null);
  // F9-B: Pro ending within 7 days (flag off → never queried)
  const proEnding = isProEnabled() ? await getProEndingSoon(authSession.user.id) : null;

  if (!data.user) {
    // the service's own read can still fail transiently after the session check passed
    return <SessionUnavailable />;
  }
  // CA-7: continue the lesson in progress, or a new student's first steps (STUDENT-DASH-1) — real state only
  // DASHBOARD-READS-FIX: the guide's Mistake Vault step stays ticked once there was any mistake (the badge counts open ones)
  const nextStep = await getNextStep(data.mistakesEver);

  return (
    <div className="py-8 bg-slate-50/50 min-h-[calc(100vh-4rem)]">
      <Container className="space-y-8">
        {showPickExam && <PickExamCard />}
        {proEnding && <ProEndingBanner endsAt={proEnding.endsAt} daysLeft={proEnding.daysLeft} />}
        {/* Welcome Header */}
        {/* BRAND-2 (#72): hero gradient header; its chips are the only glass on the dashboard */}
        <div className="hero-gradient flex flex-col md:flex-row md:items-center md:justify-between gap-4 rounded-hero p-6 sm:p-8">
          <div className="space-y-2">
            <GlassChip>Candidate Hub</GlassChip>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Welcome back, {data.user.fullName}!
            </h1>
            <p className="text-hero-fg-muted text-sm max-w-xl">
              Practice a little every day to keep your streak.
            </p>
          </div>
          <div className="glass-dark flex items-center gap-4 p-4 rounded-sheet">
            <div className="text-center px-3">
              <div className="flex items-center justify-center gap-1 text-hero-accent-text font-black text-xl">
                <Flame className="w-5 h-5 fill-current" />
                {data.streak?.current_streak || 0}
              </div>
              <span className="text-caption text-hero-fg-muted font-medium">Day Streak</span>
            </div>
            {/* BRAND-3 fix 1: no coin balance while COINS_ENABLED is off (the streak stays) */}
            {isCoinsEnabled() && (
              <>
                <div className="w-px h-8 bg-hero-fg-muted/30" />
                <div className="text-center px-3" data-coin-ui="">
                  <div className="flex items-center justify-center gap-1 text-hero-accent-text font-black text-xl">
                    <Coins className="w-5 h-5 fill-current" />
                    {data.wallet?.current_balance || 0}
                  </div>
                  <span className="text-caption text-hero-fg-muted font-medium">Coins</span>
                </div>
              </>
            )}
          </div>
        </div>

        <NextStepCard step={nextStep} />

        {/* Quick Action Hub */}
        <QuickActionCards mistakesCount={data.mistakesCount} battles={isFeatureEnabled("BATTLES")} memoryLock={isMemoryLockEnabled()} />

        {/* DASHBOARD-READS-FIX (owner, 20 Dec 2026): "Daily Recommended Tasks" and "Topic Mastery Matrix" return with REC-1
            (their tables are empty and nothing writes them); batches and recent activity sit side by side */}
        <div className="grid md:grid-cols-2 gap-8">
          {/* Enrolled Batches */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-blue-600" />
                Institutional Batches
              </CardTitle>
              <CardDescription className="text-xs">
                Coaching batches you belong to
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.enrolledBatches.length === 0 ? (
                <div className="text-center py-4 text-fg-secondary text-xs">
                  Not currently enrolled in an institutional cohort.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {data.enrolledBatches.map((b) => (
                    <div key={b.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold text-slate-900">{b.batch_name}</p>
                        <span className="text-[10px] text-slate-400">{b.institute_name}</span>
                      </div>
                      <Badge variant="indigo" className="text-[10px]">
                        {b.role}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Recent Learning Activity */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-600" />
                Recent Activity
              </CardTitle>
              <CardDescription className="text-xs">
                What you studied recently
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.recentActivity.length === 0 ? (
                <div className="text-center py-4 text-fg-secondary text-xs">
                  No recent activity recorded.
                </div>
              ) : (
                <div className="space-y-3">
                  {data.recentActivity.map((act) => (
                    <div key={act.id} className="flex items-center justify-between text-xs border-b border-slate-100 pb-2 last:border-0 last:pb-0">
                      <div>
                        <p className="font-semibold text-slate-800">{act.event_type.replace(/_/g, " ")}</p>
                        <span className="text-[10px] text-slate-400">
                          {new Date(act.occurred_at).toLocaleDateString()}
                        </span>
                      </div>
                      <span className="font-mono text-slate-500 text-[10px]">
                        {Math.round(act.time_spent_seconds / 60)}m
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </Container>
    </div>
  );
}