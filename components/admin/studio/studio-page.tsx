import React from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";

/**
 * Courage Studio page template (phase 3, decision #84): ONE primary action (R4) + quiet secondary actions; panels with
 * 18 px padding; honest empty states. Server-safe (no hooks).
 *
 * ADMIN-CONSISTENCY-1 (owner, 15 Dec 2026; mockup 159): every admin page follows the /admin/syllabus pattern, and these
 * shared parts ARE that pattern —
 *   - StudioPageHeader: title (text-h1 semibold) + one body-sm slate line on the left; the exam picker (`picker`, the
 *     shared picker, decision 137) and the actions with the one primary on the right, same row. The ONLY admin h1 (gate C-01).
 *   - count tiles (CountTiles / StudioStatStrip): big number on top, sentence-case label below; no dots, no uppercase.
 *     A selected filter tile: cl-blue-tint background + 1 px cl-blue border, the number in normal ink (aria-pressed).
 *   - StudioField: sentence-case label (the picker's own label style), never an uppercase eyebrow.
 * scripts/test_admin_consistency1.cjs keeps it that way.
 */
/** level 2: a section inside a page that already has its h1 (an h2 in the same look, one step smaller); default 1 */
export function StudioPageHeader({
  title,
  description,
  primary,
  actions,
  meta,
  picker,
  level = 1,
  id,
}: {
  /** the page title as plain text; a light span after it is allowed (e.g. "Pattern from AI for <exam>") */
  title: React.ReactNode;
  description?: React.ReactNode;
  primary?: React.ReactNode;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
  /** the shared exam picker (decision 137), shown on the right before the actions, as on /admin/syllabus */
  picker?: React.ReactNode;
  level?: 1 | 2;
  /** the heading's id (for a section's aria-labelledby) */
  id?: string;
}) {
  const Heading = level === 2 ? "h2" : "h1";
  return (
    <header className="flex flex-wrap items-end gap-4" data-studio-header="">
      <div className="min-w-0 flex-1 basis-72">
        <div className="flex flex-wrap items-center gap-2">
          <Heading id={id} className={level === 2 ? "text-h2 font-semibold text-cl-charcoal" : "text-h1 font-semibold text-cl-charcoal"}>{title}</Heading>
          {meta}
        </div>
        {description &&
          (typeof description === "string" ? (
            <p className="mt-1 max-w-3xl text-body-sm text-cl-slate">{description}</p>
          ) : (
            <div className="mt-1 max-w-3xl text-body-sm text-cl-slate">{description}</div>
          ))}
      </div>
      {picker && (
        <div className="w-full min-w-0 sm:w-auto" data-studio-picker="">
          {picker}
        </div>
      )}
      {(primary || actions) && (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto" data-studio-actions="">
          {actions}
          {primary}
        </div>
      )}
    </header>
  );
}

/** Quiet secondary action (text button / link) — never a second solid primary. */
export const studioQuietAction =
  "adm-btn-text focus-ring inline-flex min-h-10 items-center gap-1.5 rounded-control px-3 text-[13px] font-semibold text-link hover:bg-primary-50";
/** The ONE primary action of a Studio page (solid blue-700, R4). */
export const studioPrimaryAction =
  "adm-btn-primary focus-ring inline-flex min-h-10 items-center gap-1.5 rounded-control bg-primary-700 px-4 text-[14px] font-semibold text-white hover:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-50";

export interface StudioStat {
  key: string;
  label: string;
  value: number | null;
  /** the stat filters the list: render as a pressed-state button */
  active?: boolean;
}

/** The count tile, Syllabus style (ADMIN-CONSISTENCY-1). The ONLY big-number classes in the admin (gate C-02). */
export const tileClass = (active = false) =>
  cn("flex min-w-0 flex-col gap-1 rounded-card border px-4 py-3.5 text-left", active ? "border-cl-blue bg-cl-blue-tint" : "border-cl-line bg-cl-white");
export const tileNumberClass = "font-heading text-h2 font-light tabular-nums text-cl-charcoal";
export const tileLabelClass = "text-body-sm text-cl-slate";
/** the optional small secondary line under the label (e.g. the dashboard's change vs the previous period) */
export const tileNoteClass = "text-caption text-cl-slate";

/** a count as the tiles show it: en-IN digits, or a dash that reads "not available" */
export function TileNumber({ value }: { value: number | string | null | undefined }) {
  if (typeof value === "number") return <>{value.toLocaleString("en-IN")}</>;
  if (typeof value === "string" && value) return <>{value}</>;
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">not available</span>
    </>
  );
}

export interface CountTile {
  key: string;
  label: React.ReactNode;
  value: number | string | null | undefined;
  note?: React.ReactNode;
  /** extra data attributes on the tile (e.g. data-dashboard-kpi) */
  data?: Record<`data-${string}`, string>;
}

/** Static count tiles: a <dl>, number on top (visually), sentence-case label below, an optional note. */
export function CountTiles({ tiles, label, className, ...data }: { tiles: CountTile[]; label: string; className?: string } & Record<`data-${string}`, string>) {
  return (
    <dl className={cn("grid grid-cols-2 gap-3 lg:grid-cols-4", className)} aria-label={label} {...data}>
      {tiles.map((t) => (
        <div key={t.key} className={tileClass()} {...t.data}>
          <dt className={cn(tileLabelClass, "order-2")}>{t.label}</dt>
          <dd className={cn(tileNumberClass, "order-1")}>
            <TileNumber value={t.value} />
          </dd>
          {t.note && <dd className={cn(tileNoteClass, "order-3")}>{t.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A row of counts; when `onSelect` is given each count is a filter toggle (aria-pressed). */
export function StudioStatStrip({ stats, onSelect, label }: { stats: StudioStat[]; onSelect?: (key: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3" data-studio-stats="">
      {stats.map((s) => {
        const inner = (
          <>
            <span className={tileNumberClass}>
              <TileNumber value={s.value} />
            </span>
            <span className={tileLabelClass}>{s.label}</span>
          </>
        );
        return onSelect ? (
          <button
            key={s.key}
            type="button"
            aria-pressed={!!s.active}
            onClick={() => onSelect(s.key)}
            className={cn(tileClass(!!s.active), "focus-ring", !s.active && "hover:border-cl-blue-line")}
          >
            {inner}
          </button>
        ) : (
          <div key={s.key} className={tileClass()}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}

/** A Studio panel (18 px padding, card radius, hairline border). */
export function StudioPanel({ children, className, ...rest }: React.HTMLAttributes<HTMLElement> & { children: React.ReactNode }) {
  return (
    <section className={cn("rounded-card border border-line bg-surface p-[18px]", className)} {...rest}>
      {children}
    </section>
  );
}

/** Honest, useful empty state: what is empty + the one next step. */
export function StudioEmpty({ title, body, action, href }: { title: string; body: string; action?: string; href?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center" data-studio-empty="">
      <p className="text-[15px] font-semibold text-fg">{title}</p>
      <p className="max-w-md text-[13px] text-fg-secondary">{body}</p>
      {action && href && (
        <Link href={href} className={cn(studioQuietAction, "mt-1")}>
          {action} →
        </Link>
      )}
    </div>
  );
}

/** The admin field / group label: sentence case, the exam picker's label style (ADMIN-CONSISTENCY-1). Use it for a
 * <label>, <legend>, a group's <p> or a small section title — never an uppercase eyebrow. */
export const studioLabel = "text-caption font-medium text-cl-slate";
/** A small section title inside a panel or drawer (was the 13 px uppercase eyebrow) */
export const studioSectionTitle = "text-body-sm font-semibold text-cl-charcoal";
/** A table's column-header row (sentence case; was uppercase) */
export const studioTableHead = "text-caption font-medium text-cl-slate";

/** A labelled filter control (visible label; fixes unnamed selects). */
export function StudioField({ label, htmlFor, children, className }: { label: string; htmlFor: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-[9rem] flex-col gap-1", className)}>
      <label htmlFor={htmlFor} className={studioLabel}>
        {label}
      </label>
      {children}
    </div>
  );
}

/** Filter control classes (≥ 40 px, visible focus). */
export const studioControl =
  "focus-ring min-h-10 w-full rounded-control border border-line bg-surface px-3 text-[13px] text-fg";
