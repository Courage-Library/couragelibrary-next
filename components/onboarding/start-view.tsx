import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Veer } from "@/components/onboarding/veer";
import { ONBOARDING_COPY as C } from "@/content/onboarding";
import type { StartPlan } from "@/lib/onboarding/start";

/**
 * ONBOARD-1 Phase A — screen 3 "Start" (mockup decision 127): Veer's greeting, ONE hero action (resolveStart), an honest
 * note, at most two quiet rows. Pure view: the page resolves the plan; fixtures render the same component.
 */
export function StartView({ plan, name }: { plan: StartPlan; name: string | null }) {
  const { hero, note, rows } = plan;
  return (
    <div className="min-h-[calc(100vh-4rem)] bg-cl-cloud px-4 py-6 sm:py-10">
      <section aria-labelledby="start-title" className="mx-auto max-w-lg rounded-2xl bg-cl-white p-4 shadow-sm sm:p-6" data-start-kind={hero.kind}>
        <h1 id="start-title" className="sr-only">
          {C.start.pageTitle}
        </h1>
        <div className="mb-4 mt-1.5 flex items-end gap-3">
          <Veer label={C.start.veerAlt} />
          <p className="rounded-2xl rounded-bl-[4px] bg-cl-blue-tint px-3 py-2.5 text-sm text-cl-charcoal">{C.start.greeting(name)}</p>
        </div>
        <div className="rounded-2xl bg-cl-blue p-4 text-white">
          <p className="text-[12.5px] text-white/85">{hero.eyebrow}</p>
          <h2 className="mb-1 mt-1.5 font-heading text-[19px] font-semibold leading-tight">{hero.title}</h2>
          <p className="text-[13px] text-white/90">{hero.meta}</p>
          <Link href={hero.href} className="focus-ring mt-3 flex min-h-12 items-center justify-center rounded-xl bg-cl-white font-semibold text-cl-blue-text hover:bg-cl-blue-tint" data-start-primary="">
            {hero.cta}
          </Link>
        </div>
        {note && <p className="mx-0.5 my-2.5 text-[12.5px] text-cl-slate">{note}</p>}
        <ul className="mt-2 grid gap-2">
          {rows.map((r) => (
            <li key={r.href}>
              <Link href={r.href} className="focus-ring flex min-h-12 items-center gap-2.5 rounded-2xl border border-cl-line px-3 py-2.5 text-sm text-cl-charcoal hover:bg-cl-cloud">
                <span className="flex-1">{r.label}</span>
                <ArrowRight aria-hidden="true" className="size-4 text-cl-blue-text" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
