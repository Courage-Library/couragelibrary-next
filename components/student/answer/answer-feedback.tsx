import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, CircleCheck, CircleX } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { UnderlineText } from "@/components/questions/underline-text";
import a from "./player.module.css";

/**
 * UI-3 — what the answer player says after an answer (mockup tabs "right" / "wrong" / review):
 *   verdict      "Right" · "Not quite" (encouraging, never "Wrong!") · "Skipped" · "Not scored" (no answer key) — with an
 *                icon AND the word, plus an optional note ("saved to your Mistake Vault", only when the server said so)
 *   explanation  the published explanation as written (there is no separate "trap" field — owner D8)
 *   strongNote   a fact that leads, e.g. Memory Lock's "Back in 3 days"
 *   links        "Learn: <topic> →" to the canonical lesson (only when the server gave one), then the caller's quiet actions
 *                (Report, Add to Memory Lock, the Mistake Vault)
 * Nothing that has no data is shown: no pace comparison ("faster than X%" — owner D3), no coins per question.
 */
export type Verdict = "right" | "wrong" | "skipped" | "unscored";

const WORD: Record<Verdict, string> = { right: "Right", wrong: "Not quite", skipped: "Skipped", unscored: "Not scored" };
const TONE: Record<Verdict, string> = { right: a.verdictOk, wrong: a.verdictBad, skipped: a.verdictQuiet, unscored: a.verdictQuiet };

export function AnswerFeedback({
  verdict,
  note = null,
  explanation,
  emptyExplanation = null,
  strongNote = null,
  learn = null,
  live = false,
  children,
}: {
  verdict: Verdict;
  note?: string | null;
  explanation: string | null;
  /** said when no explanation is published (practice); null = say nothing (review) */
  emptyExplanation?: string | null;
  strongNote?: string | null;
  learn?: { href: string; topic: string | null } | null;
  /** announce the verdict (practice: it appears after "Check answer") */
  live?: boolean;
  children?: ReactNode;
}) {
  const text = explanation ?? emptyExplanation;
  return (
    <div className={a.feedback} data-answer-feedback={verdict}>
      <p className={`${a.verdict} ${TONE[verdict]}`} role={live ? "status" : undefined} data-verdict={verdict}>
        {verdict === "right" && <Icon icon={CircleCheck} size={20} />}
        {verdict === "wrong" && <Icon icon={CircleX} size={20} />}
        {WORD[verdict]}
        {note ? <span className={a.verdictNote}>{` · ${note}`}</span> : null}
      </p>
      {text ? (
        <p className={a.why} data-explanation="">
          <span className={a.whyLabel}>Explanation</span>
          <UnderlineText text={text} />
        </p>
      ) : null}
      {strongNote ? (
        <p className={a.noteStrong} data-strong-note="">
          {strongNote}
        </p>
      ) : null}
      {learn || children ? (
        <div className={a.links} data-answer-links="">
          {learn ? (
            <Link href={learn.href} className={a.lnk} prefetch={false} data-learn-link="">
              {`Learn: ${learn.topic || "this topic"}`}
              <Icon icon={ArrowRight} size={16} />
            </Link>
          ) : null}
          {children}
        </div>
      ) : null}
    </div>
  );
}
