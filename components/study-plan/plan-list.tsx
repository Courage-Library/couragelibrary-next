import { BookOpen, CalendarCheck, Check, ClipboardCheck, LockKeyhole, Newspaper, SquarePen, type LucideIcon } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/components/ui/cn";
import type { PlanItem, PlanItemKind, TodayPlan } from "@/lib/study-plan/plan";

/**
 * DAILY-STUDY-PLAN Phase 1 — the parts the dashboard card and the /plan page share (mockup approved 28 Dec 2026): the
 * note, the progress bar, the item rows and the all-done state. Server-rendered; no tick boxes (D5: an item turns green
 * only from real activity today). 48 px Start targets, 12 px buttons, the v3 palette tokens. One primary action (owner,
 * 28 Dec 2026): only the first open item's Start is primary; the other Starts are the secondary outline button.
 */
/** UI-0b ICONS (decision 202): each kind's Lucide icon (20 px outline) in its tile */
const ICON: Record<PlanItemKind, { name: LucideIcon; tile: string }> = {
  revise: { name: LockKeyhole, tile: "bg-danger-50 text-danger-700" },
  practice: { name: SquarePen, tile: "bg-primary-50 text-primary-700" },
  diagnostic: { name: SquarePen, tile: "bg-primary-50 text-primary-700" },
  lesson: { name: BookOpen, tile: "bg-accent-50 text-accent-700" },
  quiz: { name: Newspaper, tile: "bg-cl-violet/10 text-cl-violet" },
  "daily-mock": { name: CalendarCheck, tile: "bg-warning-50 text-warning-700" },
  "full-mock": { name: ClipboardCheck, tile: "bg-warning-50 text-warning-700" },
};

export function PlanNote({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="rounded-control bg-primary-50 px-3 py-2.5 text-body-sm text-primary-800" data-plan-note="">
      {text}
    </p>
  );
}

export function PlanProgress({ plan }: { plan: TodayPlan }) {
  const n = plan.items.length;
  const pct = n ? Math.round((plan.doneCount / n) * 100) : 0;
  return (
    <div className="flex items-center gap-3">
      <div
        role="progressbar"
        aria-label="Today's plan progress"
        aria-valuemin={0}
        aria-valuemax={n}
        aria-valuenow={plan.doneCount}
        aria-valuetext={`${plan.doneCount} of ${n} done`}
        className="h-2 flex-1 overflow-hidden rounded-full bg-ink-100"
      >
        <div className="h-full rounded-full bg-brand transition-[width] duration-300 ease-standard" style={{ width: `${pct}%` }} />
      </div>
      <span className="whitespace-nowrap text-body-sm font-semibold text-fg">
        {plan.doneCount} of {n} done
      </span>
    </div>
  );
}

function PlanRow({ item, primary }: { item: PlanItem; primary: boolean }) {
  const icon = ICON[item.kind];
  if (item.done) {
    return (
      <li className="flex min-h-15 items-center gap-3 rounded-control border border-success-200 bg-success-50 px-3 py-2.5" data-plan-item={item.kind} data-done="true">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-success-600 text-fg-inverse">
          <Check aria-hidden="true" className="size-5" strokeWidth={2.5} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-body-sm font-semibold text-success-700">
            {item.title}
            <span className="sr-only"> (done)</span>
          </p>
          <p className="text-caption text-fg-secondary">{item.reason}</p>
        </div>
      </li>
    );
  }
  return (
    <li className="flex min-h-15 items-center gap-3 rounded-control border border-line bg-surface px-3 py-2.5" data-plan-item={item.kind} data-done="false">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-control", icon.tile)}>
        <Icon icon={icon.name} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body-sm font-semibold text-fg">{item.title}</p>
        <p className="text-caption text-fg-secondary">
          {item.reason}
          <span className="sm:hidden"> · {item.minutes} min</span>
        </p>
      </div>
      <span className="hidden whitespace-nowrap text-caption text-fg-secondary sm:inline">{item.minutes} min</span>
      <ButtonLink href={item.href} variant={primary ? "primary" : "secondary"} size="md" className="h-12 px-4" aria-label={`Start: ${item.title}`} data-start={primary ? "primary" : "secondary"}>
        Start
      </ButtonLink>
    </li>
  );
}

export function PlanItems({ plan }: { plan: TodayPlan }) {
  const first = plan.items.findIndex((it) => !it.done);
  return (
    <ol className="flex flex-col gap-2" aria-label="Today's plan">
      {plan.items.map((it, i) => (
        <PlanRow key={it.kind} item={it} primary={i === first} />
      ))}
    </ol>
  );
}

export function PlanAllDone({ plan }: { plan: TodayPlan }) {
  return (
    <div className="flex flex-col items-center gap-1 px-2 py-4 text-center" data-plan-all-done="">
      <span className="mb-1 grid size-12 place-items-center rounded-full bg-success-600 text-fg-inverse">
        <Check aria-hidden="true" className="size-6" strokeWidth={2.5} />
      </span>
      <h3 className="text-h3 font-semibold text-fg">Today&apos;s plan is done</h3>
      <p className="text-body-sm text-fg-secondary">Come back tomorrow for a new plan.</p>
      <ButtonLink href={`/practice?${new URLSearchParams({ exam: plan.examSlug })}`} variant="secondary" size="md" className="mt-3 h-12">
        One more: 10 practice questions
      </ButtonLink>
    </div>
  );
}

/** the body both surfaces share: note, then progress + rows, or the all-done state */
export function PlanBody({ plan }: { plan: TodayPlan }) {
  return (
    <div className="flex flex-col gap-3">
      <PlanNote text={plan.note} />
      {plan.allDone ? (
        <PlanAllDone plan={plan} />
      ) : (
        <>
          <PlanProgress plan={plan} />
          <PlanItems plan={plan} />
        </>
      )}
    </div>
  );
}
