import type { ReactNode } from "react";
import { EnlargeImageButton, QuestionImage } from "@/components/questions/question-image";
import { UnderlineText } from "@/components/questions/underline-text";
import { optionImageAlt } from "@/lib/images/question-image";
import a from "./answer.module.css";

/**
 * UI-3 — THE option list of the answer player (the core: rows, radio inputs, images, states), one list in three looks:
 *   choose   native radio inputs (a choice only selects; the player's "Check answer" confirms — no accidental taps)
 *   checked  after the check: the key green with "Correct", a wrong choice red with "Your answer" (text + icon, never colour
 *            alone); the inputs stay, disabled, so the choice is still announced
 *   review   read-only (mock answer review): the same marks as a plain list, no inputs
 * correctKey null = no valid answer key (QB-KEY-1): no option is marked correct. No hooks: the caller owns the state.
 * The text marks ("Your answer" / "Correct" + icon) come from AnswerOptions (answer-options.tsx), which wraps this list;
 * a screen that only chooses (the mistake drill) uses OptionList alone and does not load the marks (ROUTE-JS-BUDGET).
 */
export type OptionMarks = (s: { mine: boolean; right: boolean; wrongMine: boolean }) => ReactNode;

export type OptionView = { key: string; text: string; imageUrl?: string | null };

export function OptionList({
  name,
  options,
  mode,
  selected,
  correctKey = null,
  onSelect,
  disabled = false,
  language,
  legend,
  marks,
}: {
  /** the radio group's name (one per question) */
  name: string;
  options: OptionView[];
  mode: "choose" | "checked" | "review";
  selected: string | null;
  correctKey?: string | null;
  onSelect?: (key: string) => void;
  disabled?: boolean;
  language?: string;
  /** the group's accessible name, e.g. "Question 4 of 10" */
  legend: string;
  /** the text marks of the checked / review looks (AnswerOptions passes them) */
  marks?: OptionMarks;
}) {
  const marked = mode !== "choose";
  const row = (o: OptionView) => {
    const mine = selected === o.key;
    const right = marked && correctKey !== null && correctKey === o.key;
    const wrongMine = marked && mine && correctKey !== null && !right;
    const look = right ? a.ok : wrongMine ? a.bad : mine && !marked ? a.sel : "";
    const state = right ? "correct" : wrongMine ? "your-wrong" : mine ? "yours" : "other";
    const body = (
      <>
        <span className={a.key} aria-hidden="true">
          {o.key}
        </span>
        <span className={a.optText} lang={language}>
          <QuestionImage key={o.imageUrl ?? "none"} src={o.imageUrl} alt={optionImageAlt(o.key)} kind="option" zoom={false} eager={mode !== "review"} />
          {o.text ? (
            <span>
              <UnderlineText text={o.text} />
            </span>
          ) : null}
        </span>
        {marks && marked && (right || mine) && marks({ mine, right, wrongMine })}
      </>
    );
    const cls = `${a.option} ${look} ${o.imageUrl ? a.withZoom : ""}`;
    return (
      <li key={o.key} className={a.optionWrap} data-option={state}>
        {mode === "review" ? (
          <div className={cls}>
            <span className={a.srOnly}>{`Option ${o.key}: `}</span>
            {body}
          </div>
        ) : (
          <label className={cls}>
            <input type="radio" className={a.srOnly} name={name} value={o.key} checked={mine} disabled={disabled || marked} onChange={() => onSelect?.(o.key)} />
            {body}
          </label>
        )}
        {/* next to the option, never inside it: enlarging a picture never chooses the option */}
        <EnlargeImageButton src={o.imageUrl} alt={optionImageAlt(o.key)} className={a.zoom} />
      </li>
    );
  };
  if (mode === "review") {
    return (
      <ul className={a.options} aria-label={legend} data-answer-options="review">
        {options.map(row)}
      </ul>
    );
  }
  return (
    <fieldset className={a.options} data-answer-options={mode}>
      <legend className={a.srOnly}>{legend}</legend>
      <ul className={a.options}>{options.map(row)}</ul>
    </fieldset>
  );
}
