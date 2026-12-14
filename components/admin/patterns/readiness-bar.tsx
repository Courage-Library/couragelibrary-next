import React from "react";
import { cn } from "@/components/ui/cn";
import { readinessPercent, type ReadinessTone } from "@/lib/admin/pattern-readiness";

/**
 * ADMIN-UX-12 (owner design 148): a readiness bar — published / needed. Orange while short, green when ready; never
 * red (a short pattern is work to do, not an error). The text is always present (never colour alone). Server-safe.
 */
const TONE: Record<ReadinessTone, { bar: string; text: string }> = {
  ready: { bar: "bg-success-600", text: "text-success-800" },
  short: { bar: "bg-warning-500", text: "text-warning-800" },
};

export function ReadinessBar({ filled, needed, tone, label, note, className }: { filled: number; needed: number; tone: ReadinessTone; label: string; note?: string; className?: string }) {
  const pct = readinessPercent(filled, needed);
  const t = TONE[tone];
  return (
    <div className={cn("flex min-w-[8rem] flex-col gap-1", className)} data-readiness={tone}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={needed || 0}
        aria-valuenow={Math.min(filled, needed || 0)}
        aria-label={label}
        className="h-1.5 w-full overflow-hidden rounded-badge bg-ink-100"
      >
        <div className={cn("h-full rounded-badge", t.bar)} style={{ width: `${pct}%` }} />
      </div>
      <span className={cn("text-[12px] font-semibold tabular-nums", t.text)}>{label}</span>
      {note ? (
        <span className="text-[12px] text-ink-500" data-readiness-note="">
          {note}
        </span>
      ) : null}
    </div>
  );
}
