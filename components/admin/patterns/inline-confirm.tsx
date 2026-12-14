"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "@/components/ui/cn";

/**
 * ADMIN-UX-12 (owner design 148): an in-page confirm step — the question, what it does, and two buttons — shown in
 * place of the row's actions. No browser dialog (window.confirm) and no overlay (never `fixed inset-0`: STUDIO-P3
 * B2-02). Focus moves to the confirm button's group when it opens; Escape cancels.
 */
export function InlineConfirm({
  question,
  detail,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
  className,
}: {
  question: string;
  detail?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  className?: string;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div
      role="group"
      aria-label={question}
      data-inline-confirm=""
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      className={cn("flex flex-wrap items-center gap-2 rounded-control border px-3 py-2 text-[13px]", danger ? "border-danger-200 bg-danger-50" : "border-primary-200 bg-primary-50", className)}
    >
      <p className="min-w-0 flex-1">
        <span className="font-semibold text-fg">{question}</span>
        {detail ? <span className="block text-fg-secondary">{detail}</span> : null}
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <button ref={cancelRef} type="button" onClick={onCancel} className="focus-ring inline-flex min-h-10 items-center rounded-control px-3 font-semibold text-fg hover:bg-ink-100">
          Keep
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          aria-busy={busy}
          className={cn(
            "focus-ring inline-flex min-h-10 items-center rounded-control border px-3 font-semibold disabled:opacity-50",
            danger ? "border-danger-700 text-danger-800 hover:bg-danger-100" : "border-primary-700 text-primary-800 hover:bg-primary-100",
          )}
        >
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </div>
  );
}
