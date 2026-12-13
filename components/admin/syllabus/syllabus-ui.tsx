"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import type { SyllabusSourceKind, SyllabusVersionRow } from "@/types/syllabus";

/**
 * ADMIN-UX-2 (owner decision 134, Design System v2 on the v3 palette): the small shared pieces of the syllabus page —
 * labels, button classes (12 px corners, 48 px targets, colour transitions only) and a disclosure menu.
 */

export const SOURCE_LABEL: Record<SyllabusSourceKind, string> = {
  MANUAL: "Manual",
  EXAM_KNOWLEDGE_DRAFT: "Exam Knowledge draft",
  LEGACY_MIGRATION: "Legacy migration",
  IMPORT: "Import",
};

/** "v4", or "v3 · tier1-ek-draft-v1" — the tag is dropped when it only repeats the number (no "v4 · v4"). */
export function versionLabel(v: Pick<SyllabusVersionRow, "version_number" | "version_tag">): string {
  const n = v.version_number;
  const tag = (v.version_tag ?? "").trim();
  const repeats = !tag || [`v${n}`, `${n}`, `version ${n}`, `version-${n}`].includes(tag.toLowerCase());
  return repeats ? `v${n}` : `v${n} · ${tag}`;
}

/** "tier-1" → "Tier 1"; null → "all tiers". */
export function tierLabel(tier: string | null): string {
  if (!tier) return "all tiers";
  const t = tier.replace(/[-_]+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** "2026 · Tier 1" / "All cycles · all tiers" */
export function cycleTierLabel(v: Pick<SyllabusVersionRow, "exam_cycle_id" | "tier">, cycles: Array<{ id: string; cycle_year: number }>): string {
  const year = cycles.find((c) => c.id === v.exam_cycle_id)?.cycle_year;
  return `${year ?? "All cycles"} · ${tierLabel(v.tier)}`;
}

const BTN = "focus-ring inline-flex h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control px-4 text-body-sm font-semibold transition-colors duration-120 ease-standard disabled:cursor-not-allowed";
export const btnPrimary = cn(BTN, "adm-btn-primary bg-cl-blue text-cl-white hover:bg-cl-blue-hover disabled:bg-cl-fog disabled:text-cl-slate");
export const btnSecondary = cn(BTN, "adm-btn-secondary border border-cl-line bg-cl-white text-cl-charcoal hover:bg-cl-cloud disabled:text-cl-slate");
export const btnIcon = cn(BTN, "adm-btn-secondary adm-btn-icon w-12 border border-cl-line bg-cl-white px-0 text-cl-charcoal hover:bg-cl-cloud");
/** a row inside a menu panel: full width, 48 px tall at least */
export const menuItem =
  "focus-ring flex min-h-12 w-full items-start gap-3 rounded-badge px-3 py-2.5 text-left text-body-sm text-cl-charcoal transition-colors duration-120 ease-standard hover:bg-cl-cloud disabled:cursor-not-allowed disabled:text-cl-slate disabled:hover:bg-transparent";
export const card = "rounded-card border border-cl-line bg-cl-white";

/**
 * A disclosure menu (button + panel): Esc closes it and returns focus to the button; a click outside closes it.
 * The panel holds ordinary buttons / links / labelled controls in tab order (no roving focus to learn).
 */
export function Disclosure({
  label,
  button,
  buttonClassName,
  panelClassName,
  children,
  id,
  ariaLabel,
}: {
  label?: string;
  button: ReactNode;
  buttonClassName: string;
  panelClassName?: string;
  children: (close: () => void) => ReactNode;
  id: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={wrap} className="relative">
      <button
        ref={trigger}
        type="button"
        className={buttonClassName}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={ariaLabel}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        {button}
      </button>
      {open && (
        <div
          id={id}
          className={cn(
            "absolute right-0 top-full z-30 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-control border border-cl-line bg-cl-white p-1.5 shadow-e2",
            panelClassName,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
