import { Check, X } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { OptionList, type OptionMarks, type OptionView } from "./option-list";
import a from "./answer.module.css";

export type { OptionView };

/**
 * UI-3 — THE option list of the answer player WITH its text marks (practice, Memory Lock, the mock answer review): after
 * the check / in the review the key says "Correct" with a tick and a wrong choice "Your answer" with a cross — text and
 * icon, never colour alone. The rows, inputs, images and states are OptionList (option-list.tsx); the drill, which only
 * chooses, uses OptionList alone.
 */
const marks: OptionMarks = ({ mine, right, wrongMine }) => (
  <span className={a.tags}>
    {mine && (
      <span className={`${a.tag} ${wrongMine ? a.tagBad : right ? a.tagOk : a.tagMine}`} data-label="your-answer">
        {wrongMine && <Icon icon={X} size={16} />}
        Your answer
      </span>
    )}
    {right && (
      <span className={`${a.tag} ${a.tagOk}`} data-label="correct-answer">
        <Icon icon={Check} size={16} />
        Correct
      </span>
    )}
  </span>
);

export function AnswerOptions(props: Omit<Parameters<typeof OptionList>[0], "marks">) {
  return <OptionList {...props} marks={marks} />;
}
