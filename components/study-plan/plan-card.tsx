import Link from "next/link";
import type { TodayPlan } from "@/lib/study-plan/plan";
import { PlanBody } from "./plan-list";

/**
 * DAILY-STUDY-PLAN Phase 1 (D1) — the dashboard's "Today's plan" card. It replaces the old next-step card: continuing a
 * lesson and a new student's first steps are items of the plan now. The caller renders it only for a plan with items
 * (a read error or an empty plan → no card, never a guessed one).
 */
export function PlanCard({ plan }: { plan: TodayPlan }) {
  return (
    <section aria-labelledby="today-plan-title" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-5" data-plan-card="">
      <div>
        <h2 id="today-plan-title" className="text-h3 font-semibold text-fg">
          Today&apos;s plan
        </h2>
        <p className="text-body-sm text-fg-secondary">{plan.summary}</p>
      </div>
      <PlanBody plan={plan} />
      <div className="flex items-center justify-between gap-3 text-body-sm text-fg-secondary">
        <span>Ticks itself as you study</span>
        <Link href="/plan" className="focus-ring inline-flex min-h-12 items-center rounded-control font-semibold text-primary-700 hover:underline">
          Full plan <span aria-hidden="true">&nbsp;→</span>
        </Link>
      </div>
    </section>
  );
}
