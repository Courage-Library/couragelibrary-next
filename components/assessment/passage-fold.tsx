import { UnderlineText } from "@/components/questions/underline-text";
import type { PassageInfo } from "@/lib/assessment/passage-groups";

/**
 * PASSAGE-GROUPS P2a — the Mistake Vault's folded passage: a native <details> ("Show the passage"), no client JS. Plain text
 * through UnderlineText (no markdown, no HTML). Rendered only for a question of a set.
 */
export function PassageFold({ passage, className }: { passage: PassageInfo; className?: string }) {
  return (
    <details className={className} data-passage-fold="">
      <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-lg text-body-sm font-semibold text-cl-blue-text">
        Show the passage{passage.kind === "cloze" ? " (fill the blanks)" : ""}
      </summary>
      <div className="mt-2 space-y-2 rounded-xl border border-cl-line bg-cl-cloud p-3">
        {passage.title && <p className="text-body-sm font-bold text-cl-charcoal">{passage.title}</p>}
        <div className="whitespace-pre-wrap text-body-sm leading-relaxed text-cl-charcoal" data-passage-text="">
          <UnderlineText text={passage.text} />
        </div>
      </div>
    </details>
  );
}
