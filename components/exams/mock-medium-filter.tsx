"use client";

/**
 * MOCK-MEDIUM (163): the exam page's medium filter — All / English medium / Hindi medium. Offered by ExamMocks only when
 * the list holds both an English- and a Hindi-medium mock; preselected per Q3 (the latest attempt's medium, else the
 * language preference). A mock without a medium shows under every filter. The cards are rendered on the server and
 * passed in; this component only chooses which to show (no data read here).
 */
import { useState, type ReactNode } from "react";
import { matchesMedium, type Medium, type MediumFilter } from "@/lib/mocks/medium";

export type MediumCard = { key: string; medium: Medium | null; node: ReactNode };

const OPTIONS: readonly MediumFilter[] = ["all", "en", "hi"];

/**
 * ROUTE-HEADROOM-1 (owner D1, 2 Jan 2027): `optionClass` = the outline pill's classes for the pressed (on) and the other
 * (off) option, resolved on the server by pillClasses() in exam-home.tsx — this island ships no class merger.
 */
export function MockMediumFilter({ initial, labels, cards, optionClass }: { initial: MediumFilter; labels: { legend: string; all: string; en: string; hi: string }; cards: MediumCard[]; optionClass: { on: string; off: string } }) {
  const [value, setValue] = useState<MediumFilter>(initial);
  return (
    <div className="flex flex-col gap-4" data-mock-medium-filter={value}>
      <div role="group" aria-label={labels.legend} className="flex flex-wrap items-center gap-2">
        <span className="text-body-sm text-fg-secondary">{labels.legend}</span>
        {OPTIONS.map((v) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => setValue(v)} className={value === v ? optionClass.on : optionClass.off}>
            {labels[v]}
          </button>
        ))}
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards
          .filter((c) => matchesMedium(c, value))
          .map((c) => (
            <li key={c.key} className="flex" data-medium={c.medium ?? ""}>
              {c.node}
            </li>
          ))}
      </ul>
    </div>
  );
}
