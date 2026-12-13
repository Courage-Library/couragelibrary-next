"use client";

import Link from "next/link";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";

/**
 * Pill tabs — owner decision 136 (DESIGN_SYSTEM.md §17, LOCKED). Soft pills, never an underline:
 * inactive slate text, no background (hover: cloud); active cl-blue-tint background + blue text, weight 600; an optional
 * count beside the name in 12 px; 8 / 14 px padding, 10 px radius, 48 px tall (PILL-TABS-48); the row scrolls inside its container on a
 * phone (never the page). Dark (the inert dark: variant): tinted navy background + light blue text (≥ 4.5:1, gated).
 * Active text is cl-blue-text, the readable shade of cl-blue (cl-blue on the tint is 4.41:1, under 4.5).
 *
 * Two forms: PillRouteTabs (links between pages, aria-current="page") and PillTabs (in-page ARIA tabs: roving
 * tabindex, ←/→ wrap, Home/End).
 */
export function pillTabClass(on: boolean) {
  return cn(
    "focus-ring inline-flex min-h-12 shrink-0 items-center gap-2 whitespace-nowrap rounded-[10px] px-3.5 py-2 text-body-sm transition-colors duration-120 ease-standard",
    on
      ? "bg-cl-blue-tint font-semibold text-cl-blue-text dark:bg-cl-tab-dark-tint dark:text-cl-blue-light"
      : "font-medium text-cl-slate hover:bg-cl-cloud hover:text-cl-charcoal dark:text-cl-tab-dark-slate dark:hover:bg-cl-charcoal-2 dark:hover:text-cl-white",
  );
}

/** The row: one line; on a narrow screen it scrolls sideways inside its own box. */
export const pillRowClass = "flex min-w-0 max-w-full gap-1.5 overflow-x-auto overscroll-x-contain";

export function PillCount({ children }: { children: ReactNode }) {
  return (
    <span className="text-caption font-medium tabular-nums opacity-90" data-pill-count="">
      {children}
    </span>
  );
}

export interface PillRoute {
  href: string;
  label: string;
  count?: ReactNode;
}

/** Route tabs: links stay links (no tab roles); the current page carries aria-current="page". */
export function PillRouteTabs({ label, tabs, current, ...data }: { label: string; tabs: PillRoute[]; current: string | null } & DataAttrs) {
  return (
    <nav aria-label={label} className="min-w-0 max-w-full" {...data}>
      <ul className={pillRowClass} data-pill-row="">
        {tabs.map((t) => {
          const on = t.href === current;
          return (
            <li key={t.href} className="shrink-0">
              <Link href={t.href} aria-current={on ? "page" : undefined} className={pillTabClass(on)} data-pill-tab="">
                {t.label}
                {t.count != null && <PillCount>{t.count}</PillCount>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export interface PillTab {
  key: string;
  label: ReactNode;
  /** shown beside the name in 12 px ("1/52", "19 · ~23 Q") */
  count?: ReactNode;
}

type DataAttrs = { [k: `data-${string}`]: string | undefined };

/**
 * In-page tabs (ARIA tabs pattern). The parent owns the selection (onSelect may refuse, e.g. "Discard changes?").
 * scroll=false when the row already sits in a scrolling box with other buttons (the syllabus version page).
 */
export function PillTabs({
  label,
  tabs,
  selected,
  onSelect,
  controls,
  idPrefix = "tab",
  scroll = true,
  ...data
}: {
  label: string;
  tabs: PillTab[];
  selected: string | null;
  onSelect: (key: string) => void;
  /** id of the tab panel */
  controls?: string;
  idPrefix?: string;
  scroll?: boolean;
} & DataAttrs) {
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const focusable = tabs.some((t) => t.key === selected) ? selected : (tabs[0]?.key ?? null);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = tabs.length;
    const j =
      e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (j < 0 || !tabs[j]) return;
    e.preventDefault();
    onSelect(tabs[j].key);
    refs.current.get(tabs[j].key)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} aria-orientation="horizontal" className={scroll ? pillRowClass : "flex gap-1.5"} data-pill-row="" {...data}>
      {tabs.map((t, i) => {
        const on = t.key === selected;
        return (
          <button
            key={t.key}
            ref={(el) => {
              if (el) refs.current.set(t.key, el);
              else refs.current.delete(t.key);
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-${t.key}`}
            aria-selected={on}
            aria-controls={controls}
            tabIndex={t.key === focusable ? 0 : -1}
            onClick={() => onSelect(t.key)}
            onKeyDown={(e) => onKey(e, i)}
            className={pillTabClass(on)}
            data-pill-tab=""
          >
            {t.label}
            {t.count != null && <PillCount>{t.count}</PillCount>}
          </button>
        );
      })}
    </div>
  );
}
