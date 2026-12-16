"use client";

import React, { useRef } from "react";
import { cn } from "@/lib/utils";
import { CheckCircle2 } from "lucide-react";
import { EnlargeImageButton, QuestionImage } from "@/components/questions/question-image";
import { optionImageAlt } from "@/lib/images/question-image";
import { UnderlineText } from "@/components/questions/underline-text";

export interface OptionItem {
  key: string;
  text: string;
  imageUrl?: string | null;
}

interface QuestionOptionsProps {
  options: OptionItem[];
  optionsType?: string;
  selectedOption: string | null;
  onSelectOption: (optionKey: string) => void;
  disabled?: boolean;
  /** accessible name of the group (e.g. "Answer options for question 12") */
  label?: string;
}

/**
 * F3 (R10): the answer options are a real radio group — role="radiogroup" with one role="radio" button per option,
 * aria-checked, a roving tab stop (Tab enters at the chosen option, ↑ / ↓ move between options), a visible focus ring
 * and ≥ 48 px targets. The chosen option is shown by a filled key badge AND a check icon (never colour alone).
 * ← / → are left to the player for question navigation. Shared by the mock player, live tests, battles and admin review.
 */
export function QuestionOptions({ options, optionsType = "text", selectedOption, onSelectOption, disabled = false, label = "Answer options" }: QuestionOptionsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const isPureImage = optionsType === "image";
  const focusIndex = Math.max(0, options.findIndex((o) => o.key === selectedOption));

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    e.stopPropagation();
    const next = (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
    refs.current[next]?.focus();
    if (!disabled) onSelectOption(options[next].key);
  };

  return (
    <div className="space-y-2.5 pt-2">
      <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={cn("grid gap-2.5", isPureImage ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}>
        {options.map((option, i) => {
          const isSelected = selectedOption === option.key;
          const hasImage = Boolean(option.imageUrl);
          return (
            <div key={option.key} className="relative">
              <button
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={disabled}
                tabIndex={i === focusIndex ? 0 : -1}
                onClick={() => {
                  if (!disabled) onSelectOption(option.key);
                }}
                onKeyDown={(e) => onKeyDown(e, i)}
                className={cn(
                  "focus-ring flex min-h-12 w-full items-start gap-3.5 rounded-xl border p-3.5 text-left transition-colors sm:p-4 select-none",
                  // the tick and the enlarge button have their own column: choosing an option never resizes its image
                  hasImage && "pr-16 sm:pr-16",
                  disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer",
                  isSelected ? "border-2 border-primary-600 bg-primary-50 text-fg" : "border-line bg-surface text-fg hover:border-ink-300 hover:bg-ink-50",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold", isSelected ? "bg-primary-700 text-fg-inverse" : "bg-ink-100 text-fg")}
                >
                  {option.key}
                </span>
                <span className="min-w-0 flex-1 space-y-2">
                  <span className="sr-only">Option {option.key}: </span>
                  <QuestionImage key={option.imageUrl ?? "none"} src={option.imageUrl} alt={optionImageAlt(option.key)} kind="option" zoom={false} eager />
                  {(!isPureImage || !hasImage) && option.text && <span className="block pt-0.5 text-body font-medium leading-relaxed"><UnderlineText text={option.text} /></span>}
                </span>
                {isSelected && <CheckCircle2 aria-hidden="true" className={cn("size-5 shrink-0 text-primary-700", hasImage ? "absolute right-5 top-4" : "mt-1")} />}
              </button>
              {/* sibling of the radio (a button cannot contain a button) */}
              <EnlargeImageButton src={option.imageUrl} alt={optionImageAlt(option.key)} className="absolute bottom-2 right-2" />
            </div>
          );
        })}
      </div>
    </div>
  );
}
