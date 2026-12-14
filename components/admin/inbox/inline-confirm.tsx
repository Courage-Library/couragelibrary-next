"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { btnPrimary, btnSecondary } from "@/components/admin/exam-onboarding/exams-ui";

/**
 * ADMIN-UX-13: the in-page confirm (no browser dialog). "Verb…" opens a short box under the button: what will happen, an
 * optional required reason (min length, counted live), then ONE confirm button and Cancel. Nothing runs before Confirm.
 */
export const btnDanger =
  "adm-btn-primary focus-ring inline-flex h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control bg-danger-700 px-4 text-body-sm font-semibold text-cl-white transition-colors duration-120 ease-standard hover:bg-danger-800 disabled:cursor-not-allowed disabled:bg-cl-fog disabled:text-cl-slate";

export function InlineConfirm({
  trigger,
  title,
  children,
  confirmLabel,
  tone = "primary",
  reason,
  disabled = false,
  onConfirm,
  triggerClass,
  ...data
}: {
  /** the button text, ending in "…" */
  trigger: string;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  /** a required reason: label + minimum length */
  reason?: { label: string; min: number };
  disabled?: boolean;
  /** resolve to an error text to keep the box open, or null when done */
  onConfirm: (reason: string) => Promise<string | null>;
  triggerClass?: string;
} & { [k: `data-${string}`]: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const short = reason ? text.trim().length < reason.min : false;

  if (!open) {
    return (
      <button type="button" className={`${triggerClass ?? btnSecondary} self-start`} disabled={disabled} onClick={() => setOpen(true)} {...data}>
        {trigger}
      </button>
    );
  }
  return (
    <div role="group" aria-labelledby={`${id}-t`} className="flex w-full flex-col gap-3 rounded-card border border-cl-line bg-cl-cloud p-4" data-inline-confirm="">
      <p id={`${id}-t`} className="text-body font-semibold text-cl-charcoal">
        {title}
      </p>
      {children && <div className="text-body-sm text-cl-charcoal">{children}</div>}
      {reason && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-r`} className="text-body-sm font-medium text-cl-charcoal">
            {reason.label}
          </label>
          <textarea
            id={`${id}-r`}
            rows={3}
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-describedby={`${id}-h`}
            className="focus-ring min-h-12 rounded-control border border-cl-line bg-cl-white px-3 py-2 text-body-sm text-cl-charcoal"
            data-confirm-reason=""
          />
          <span id={`${id}-h`} className="text-caption text-cl-slate">
            At least {reason.min} characters.
          </span>
        </div>
      )}
      {error && (
        <p role="alert" className="text-body-sm font-medium text-danger-800">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={cn(tone === "danger" ? btnDanger : btnPrimary)}
          disabled={busy || short}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const r = await onConfirm(text.trim()).catch(() => "Something went wrong. Please try again.");
            setBusy(false);
            if (r) setError(r);
            else {
              setOpen(false);
              setText("");
            }
          }}
          data-confirm-go=""
        >
          {busy ? "Saving…" : confirmLabel}
        </button>
        <button type="button" className={btnSecondary} disabled={busy} onClick={() => (setOpen(false), setError(null))}>
          Cancel
        </button>
      </div>
    </div>
  );
}
