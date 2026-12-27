"use client";

import { useRef } from "react";
import { UnderlineText } from "@/components/questions/underline-text";
import type { PassageInfo } from "@/lib/assessment/passage-groups";

/**
 * PASSAGE-GROUPS P2a — one set's passage (reading or cloze), plain text through UnderlineText (no markdown, no HTML), as
 * the console, the result and the Mistake Vault show it.
 *   variant "column": the desktop console column (≥ 1280 px; the column itself scrolls, keyed by the group)
 *   variant "inline": the console below 1280 px — above the question, no inner scroll, ending in "Go to question ↓"
 *                     (owner §9 answer 2: one scroll area), which scrolls the next element (the question) into view
 *   variant "review": the result / solution / vault view
 */
export function PassageBlock({ passage, range, variant }: { passage: PassageInfo; range: string; variant: "column" | "inline" | "review" }) {
  const ref = useRef<HTMLElement>(null);
  const heading = passage.kind === "cloze" ? "Read the passage and fill the blanks" : "Read the passage";
  return (
    <section ref={ref} aria-label={`Passage for questions ${range}`} data-passage-block={variant} className="space-y-3">
      <p className="text-caption font-semibold uppercase tracking-wide text-cl-blue-text">
        {heading} · {range.includes("–") ? `questions ${range} use it` : `question ${range} uses it`}
      </p>
      {passage.title && <h3 className="text-body font-bold text-cl-charcoal">{passage.title}</h3>}
      <div className="whitespace-pre-wrap text-body leading-relaxed text-cl-charcoal" data-passage-text="">
        <UnderlineText text={passage.text} />
      </div>
      {variant === "inline" && (
        <button
          type="button"
          className="focus-ring min-h-12 rounded-lg px-2 text-body-sm font-semibold text-cl-blue-text hover:underline"
          onClick={() => (ref.current?.parentElement?.nextElementSibling as HTMLElement | null)?.scrollIntoView({ block: "start", behavior: "smooth" })}
          data-passage-goto=""
        >
          Go to question ↓
        </button>
      )}
    </section>
  );
}

/**
 * PASSAGE-GROUPS P2a — the result / solution view of a set question: "Set 2 · 3 of 5 right", the passage, and
 * "Other questions from this passage" (buttons; onGo opens that question). Shown left of the question card from 1280 px,
 * above it below that. Only for a question with a passage — a mock without sets renders nothing new.
 */
export function PassageReview({
  group,
  passage,
  members,
  current,
  onGo,
}: {
  group: string;
  passage: PassageInfo;
  /** the set's questions in this result, in order */
  members: Array<{ questionOrder: number; isCorrect: boolean }>;
  current: number;
  onGo: (order: number) => void;
}) {
  const right = members.filter((m) => m.isCorrect).length;
  const orders = members.map((m) => m.questionOrder);
  const range = orders.length > 1 ? `${Math.min(...orders)}–${Math.max(...orders)}` : String(orders[0] ?? current);
  const others = members.filter((m) => m.questionOrder !== current);
  return (
    <aside className="space-y-3 rounded-2xl border border-cl-line bg-cl-white p-4 sm:p-5" data-passage-review="">
      <p className="text-body-sm font-semibold text-cl-charcoal" data-passage-score="">
        Set {group.slice(1)} · {right} of {members.length} right
      </p>
      <PassageBlock passage={passage} range={range} variant="review" />
      {others.length > 0 && (
        <div className="space-y-2">
          <p className="text-caption font-semibold text-cl-slate">Other questions from this passage</p>
          <div className="flex flex-wrap gap-2" data-passage-others="">
            {others.map((m) => (
              <button
                key={m.questionOrder}
                type="button"
                onClick={() => onGo(m.questionOrder)}
                className="focus-ring inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-cl-line bg-cl-white px-3 text-body-sm font-semibold text-cl-charcoal tabular-nums hover:bg-cl-cloud"
              >
                Q {m.questionOrder}
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
