import Link from "next/link";
import { ONBOARDING_COPY as C } from "@/content/onboarding";

/**
 * ONBOARD-1 Phase A — screen 4 (mockup decision 127, Q4): on the dashboard while the student has no main exam (setup not
 * finished, or "Decide later"). Not dismissible: it goes away once a main exam is chosen. The mockup's "Free lessons"
 * card is left out until a lesson index exists (LEARN_INDEX_READY is false: there is no page to send it to).
 */
export function PickExamCard() {
  return (
    <section aria-labelledby="pick-exam-title" className="grid gap-2.5" data-pick-exam-card="">
      <div className="rounded-2xl border-[1.5px] border-cl-blue bg-cl-blue-tint p-4">
        <h2 id="pick-exam-title" className="font-heading text-base font-semibold text-cl-charcoal">
          {C.pickCard.title}
        </h2>
        <p className="mt-1 text-[13px] text-cl-slate">{C.pickCard.text}</p>
        <Link href="/onboarding" className="focus-ring mt-2.5 flex min-h-12 items-center justify-center rounded-xl bg-cl-blue px-5 text-[15px] font-semibold text-white hover:bg-cl-blue-hover sm:inline-flex">
          {C.pickCard.cta}
        </Link>
      </div>
      <Link href="/exams" className="focus-ring block min-h-12 rounded-2xl border border-cl-line bg-cl-white p-3 text-[13px] text-cl-slate hover:bg-cl-cloud">
        <b className="block text-sm text-cl-charcoal">{C.pickCard.explore}</b>
        {C.pickCard.exploreNote}
      </Link>
    </section>
  );
}
