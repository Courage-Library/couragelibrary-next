import Link from "next/link";
import { Check, Lock } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { btnPrimary, btnSecondary, card } from "@/components/admin/syllabus/syllabus-ui";
import type { SyllabusSetup } from "@/lib/syllabus/setup";

/**
 * ADMIN-UX-2 fixes (decision 134): an exam with no syllabus gets two steps instead of a dead end —
 * 1. Add the exam pattern (Create pattern → New pattern with exam + cycle, back here after the save; ✓ when done)
 * 2. Build the syllabus (Add subjects, opens after step 1; admin only — staff see who does it).
 * Links only: the pages behind them guard themselves.
 */
export function SyllabusSetupSteps({ examTitle, setup }: { examTitle: string; setup: SyllabusSetup }) {
  const done1 = setup.hasPattern;
  const step = (n: number, done: boolean) => (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full text-body-sm font-semibold",
        done ? "bg-cl-result-green-surface text-cl-result-green-text" : "bg-cl-blue-tint text-cl-blue-text",
      )}
    >
      {done ? <Check className="size-4" /> : n}
    </span>
  );
  return (
    <section className={cn(card, "flex flex-col gap-4 p-5 sm:p-6")} aria-labelledby="setup-title" data-empty-state="" data-setup-steps="">
      <div>
        <h2 id="setup-title" className="font-heading text-h3 font-semibold text-cl-charcoal">
          {examTitle} has no syllabus yet
        </h2>
        <p className="mt-1 text-body-sm text-cl-slate">Two steps. Students see nothing for this exam until step 2 is published.</p>
      </div>
      <ol className="flex flex-col gap-3">
        <li className="flex flex-wrap items-center gap-3 rounded-control border border-cl-line p-4" data-setup-step="1" data-done={done1 || undefined}>
          {step(1, done1)}
          <div className="min-w-0 flex-1 basis-56">
            <p className="font-semibold text-cl-charcoal">
              Add the exam pattern{done1 && <span className="sr-only"> (done)</span>}
            </p>
            <p className="text-body-sm text-cl-slate">
              {done1 ? "Done. The syllabus subjects come from it." : "Papers, sections, questions, marks, time. The syllabus subjects come from it."}
            </p>
          </div>
          {!done1 &&
            (setup.createPatternHref ? (
              <Link href={setup.createPatternHref} className={btnPrimary} data-create-pattern="">
                Create pattern
              </Link>
            ) : (
              setup.addCycleHref && (
                <Link href={setup.addCycleHref} className={btnSecondary} data-add-cycle-first="">
                  Add a cycle first
                </Link>
              )
            ))}
        </li>
        <li className="flex flex-wrap items-center gap-3 rounded-control border border-cl-line p-4" data-setup-step="2">
          {step(2, false)}
          <div className="min-w-0 flex-1 basis-56">
            <p className="font-semibold text-cl-charcoal">Build the syllabus</p>
            <p id="setup-step2-note" className="text-body-sm text-cl-slate">
              {!setup.isAdmin
                ? "An admin builds the syllabus from the pattern."
                : done1
                  ? "Add subjects from the pattern, one at a time."
                  : "Add subjects from the pattern, one at a time — opens after step 1."}
            </p>
          </div>
          {setup.isAdmin &&
            (setup.addSubjectsHref ? (
              <Link href={setup.addSubjectsHref} className={done1 ? btnPrimary : btnSecondary} data-add-subjects="">
                Add subjects
              </Link>
            ) : (
              <button type="button" className={btnSecondary} disabled aria-describedby="setup-step2-note" data-add-subjects="" data-disabled="">
                <Lock aria-hidden="true" className="size-4" /> Add subjects
              </button>
            ))}
        </li>
      </ol>
    </section>
  );
}
