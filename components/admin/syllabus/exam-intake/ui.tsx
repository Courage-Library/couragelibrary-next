import React from "react";

/** EXAM-INTAKE-1 E2: shared look of screens 2–4 (mockup v4.1) on the site's design tokens; 44 px touch targets. */
export const card = "rounded-card border border-line bg-surface p-5";
export const btn =
  "adm-btn-secondary focus-ring inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-line-control bg-surface px-4 text-[14px] font-semibold text-fg hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-50";
export const btnPrimary =
  "adm-btn-primary focus-ring inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary-700 px-4 text-[14px] font-semibold text-white hover:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-50";
export const btnGhost =
  "adm-btn-text focus-ring inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[14px] font-semibold text-link hover:bg-primary-50 disabled:cursor-not-allowed disabled:opacity-50";
export const crumbLink = "focus-ring rounded-badge text-link underline-offset-2 hover:underline";

const TONE = {
  green: "bg-success-50 text-success-800",
  amber: "bg-warning-50 text-warning-800",
  muted: "bg-ink-100 text-fg-secondary",
  blue: "bg-primary-50 text-primary-800",
  coral: "bg-danger-50 text-danger-800",
} as const;

export function Chip({ tone, children }: { tone: keyof typeof TONE; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-badge px-2.5 py-0.5 text-[12px] font-semibold ${TONE[tone]}`}>
      <span aria-hidden="true" className="size-[7px] rounded-full bg-current" />
      {children}
    </span>
  );
}
