import type { ReactNode } from "react";
import { QuestionImage } from "@/components/questions/question-image";
import { UnderlineText } from "@/components/questions/underline-text";
import { figureAlt } from "@/lib/images/question-image";
import a from "./answer.module.css";

/**
 * UI-3 — the question of the answer player: an optional tag slot (practice and the mock review pass the past-paper tag;
 * never a mock being taken; the drill passes none, so it does not load the tag), the text (the [[u]] underline marks;
 * question content in its own language) and the figure. No hooks: practice, the drill and the
 * mock review all render the same stem; `compact` = the review's smaller reading size.
 */
export function QuestionStem({
  text,
  order,
  language,
  imageUrl = null,
  tag = null,
  compact = false,
  eager = false,
}: {
  text: string;
  /** the question's number (the figure's alt text) */
  order: number;
  language?: string;
  imageUrl?: string | null;
  /** e.g. the past-paper tag (practice, the mock review) */
  tag?: ReactNode;
  compact?: boolean;
  eager?: boolean;
}) {
  return (
    <div className={a.stemBox} data-question-stem="">
      {tag}
      <p className={compact ? `${a.stem} ${a.stemCompact}` : a.stem} lang={language}>
        <UnderlineText text={text} />
      </p>
      <QuestionImage key={imageUrl ?? "none"} src={imageUrl} alt={figureAlt(order)} eager={eager} />
    </div>
  );
}
