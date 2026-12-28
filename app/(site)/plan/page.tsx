import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Container } from "@/components/ui/layout";
import { ButtonLink } from "@/components/ui/button";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { PlanBody } from "@/components/study-plan/plan-list";
import { getServerSession } from "@/lib/auth/session";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { loadTodayPlan } from "@/lib/study-plan/server";
import { formatMinutes } from "@/lib/settings/study-plan";

/**
 * DAILY-STUDY-PLAN Phase 1 — the full "Today's plan" page (mockup approved 28 Dec 2026): the same plan as the dashboard
 * card (lib/study-plan/plan.ts) with two side cards, days to the exam and the daily study time (→ Settings → Study plan).
 * No week strip (Phase 2). A read error → the error state, never a guessed plan.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Today's plan", robots: { index: false, follow: false } };

function SideCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-4" aria-label={label}>
      <p className="text-body-sm text-fg-secondary">{label}</p>
      {children}
    </section>
  );
}

function Kpi({ value, unit }: { value: string; unit: string }) {
  return (
    <p className="mt-1 font-heading text-display font-light leading-none text-fg">
      {value}
      <span className="ml-1 font-sans text-body-sm font-normal text-fg-secondary">{unit}</span>
    </p>
  );
}

export default async function PlanPage() {
  const session = await getServerSession();
  if (session.state === "error") return <SessionUnavailable />;
  if (session.state === "none") redirect(loginRedirectPath("/plan"));

  const result = await loadTodayPlan(await createServerSupabaseClient(), session.user.id);

  if (result.kind !== "plan") {
    return (
      <Container className="py-8">
        <div className="mx-auto flex max-w-xl flex-col items-start gap-3 rounded-card border border-line bg-surface p-6" data-plan-state={result.kind}>
          <h1 className="text-h2 font-semibold text-fg">Today&apos;s plan</h1>
          {result.kind === "no-exam" ? (
            <>
              <p className="text-body text-fg-secondary">Pick your exam and we will plan each day for you: revision, practice, a lesson and today&apos;s mock.</p>
              <ButtonLink href="/onboarding" size="md" className="h-12">
                Pick your exam
              </ButtonLink>
            </>
          ) : (
            <>
              <p className="text-body text-fg-secondary">We could not load your plan just now. Your progress is safe.</p>
              <ButtonLink href="/plan" size="md" className="h-12">
                Try again
              </ButtonLink>
            </>
          )}
        </div>
      </Container>
    );
  }

  const { plan, examDate } = result;
  const days = plan.daysToExam;
  const dateLine =
    examDate.kind === "official"
      ? `${plan.examTitle} · ${examDate.text}${examDate.tentative ? " (not final)" : ""}`
      : examDate.kind === "own"
        ? `${plan.examTitle} · your date, ${examDate.text}`
        : `${plan.examTitle} · date not announced yet`;
  const minutes = formatMinutes(plan.dailyMinutes);

  return (
    <Container className="py-8">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-4">
          <div>
            <h1 className="text-h2 font-semibold text-fg">Today&apos;s plan</h1>
            <p className="text-body-sm text-fg-secondary" data-plan-summary="">
              {plan.summary}
            </p>
          </div>
          {plan.items.length === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-card border border-line bg-surface p-5" data-plan-state="empty">
              <p className="text-body text-fg">Nothing is planned for today yet.</p>
              <ButtonLink href={`/practice?${new URLSearchParams({ exam: plan.examSlug })}`} variant="secondary" size="md" className="h-12">
                Practice a topic
              </ButtonLink>
            </div>
          ) : (
            <PlanBody plan={plan} />
          )}
          <p className="text-body-sm text-fg-secondary">Items tick themselves when you finish them today.</p>
        </div>
        <aside className="flex flex-col gap-4" aria-label="Your study settings">
          <SideCard label="Days to exam">
            {days === null ? <p className="mt-1 text-h3 font-semibold text-fg">Not set</p> : <Kpi value={String(days)} unit={days === 1 ? "day" : "days"} />}
            <p className="mt-2 text-caption text-fg-secondary">{dateLine}</p>
            {examDate.kind === "none" && (
              <Link href="/settings/study-plan" className="focus-ring mt-1 inline-flex min-h-12 items-center rounded-control text-body-sm font-semibold text-primary-700 hover:underline">
                Add your exam date
              </Link>
            )}
          </SideCard>
          <SideCard label="Daily study time">
            <p className="mt-1 font-heading text-h1 font-semibold text-fg" data-daily-minutes="">
              {minutes}
            </p>
            {!plan.dailyMinutesSet && <p className="mt-2 text-caption text-fg-secondary">Not set yet, so the plan uses 1 hour.</p>}
            <Link href="/settings/study-plan" className="focus-ring mt-1 inline-flex min-h-12 items-center rounded-control text-body-sm font-semibold text-primary-700 hover:underline">
              Change in Settings → Study plan
            </Link>
          </SideCard>
        </aside>
      </div>
    </Container>
  );
}
