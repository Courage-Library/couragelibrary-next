import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/components/ui/cn";

/**
 * ONBOARD-FIX-1 (settings mockup v4) — THE row style of every Settings pane: one card of rows, each row an icon box,
 * a bold label with a small line under it, an optional tag, and a chevron when it opens something. The same style on
 * every pane (owner: "sub-pages styled differently from categories" was a bug). No hooks: used by server and client
 * components alike. Design tokens only (cl-*), 48 px targets, no animation.
 */
export type TagTone = "muted" | "blue" | "ok" | "warn";

export function Tag({ tone = "muted", children }: { tone?: TagTone; children: React.ReactNode }) {
  const c = tone === "blue" ? "bg-cl-blue-tint text-cl-blue-text" : tone === "ok" ? "bg-success-50 text-success-700" : tone === "warn" ? "bg-warning-50 text-warning-800" : "bg-cl-cloud text-cl-slate";
  return <span className={cn("shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-caption font-medium", c)}>{children}</span>;
}

export function IconBox({ icon, red = false }: { icon: LucideIcon; red?: boolean }) {
  return (
    <span className={cn("grid size-[34px] shrink-0 place-items-center rounded-[10px]", red ? "bg-danger-50 text-danger-700" : "bg-cl-cloud text-cl-slate")}>
      <Icon icon={icon} size={18} />
    </span>
  );
}

export function PaneTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mb-[18px] font-heading text-[24px] font-semibold leading-tight text-cl-charcoal">
      {children}
    </h2>
  );
}

export function SettingsSection({ id, title, sub, danger = false, children }: { id: string; title?: string; sub?: string; danger?: boolean; children: React.ReactNode }) {
  return (
    <section aria-labelledby={title ? id : undefined} className="mb-[26px]">
      {title && (
        <h3 id={id} className={cn("font-heading text-base font-semibold", danger ? "text-danger-700" : "text-cl-charcoal")}>
          {title}
        </h3>
      )}
      {sub && <p className="mb-2.5 mt-0.5 text-[13.5px] text-cl-slate">{sub}</p>}
      {children}
    </section>
  );
}

export function RowCard({ danger = false, children, ...rest }: { danger?: boolean; children: React.ReactNode } & React.HTMLAttributes<HTMLUListElement>) {
  return (
    <ul className={cn("overflow-hidden rounded-card border bg-cl-white", danger ? "border-danger-200" : "border-cl-line")} {...rest}>
      {children}
    </ul>
  );
}

const ROW = "flex min-h-[60px] w-full items-center gap-3.5 px-4 py-3.5 text-left text-[14.5px]";

type RowProps = {
  icon: LucideIcon;
  label: React.ReactNode;
  value?: React.ReactNode;
  tag?: React.ReactNode;
  tagTone?: TagTone;
  red?: boolean;
  /** a button row (opens a popup) */
  onClick?: () => void;
  /** a link row */
  href?: string;
  /** a plain <a> (a full page load: never intercepted, e.g. the delete screens) */
  document?: boolean;
  trailing?: React.ReactNode;
  disabled?: boolean;
  data?: Record<string, string>;
  /** an accessible name for an icon-only meaning (the label is already the visible name) */
  ariaLabel?: string;
};

/** one row: static (no action), a button (opens a popup) or a link — the same look in every case */
export function Row({ icon, label, value, tag, tagTone, red = false, onClick, href, document: full = false, trailing, disabled, data, ariaLabel }: RowProps) {
  const inner = (
    <>
      <IconBox icon={icon} red={red} />
      <span className="flex min-w-0 flex-1 flex-col">
        <b className={cn("font-semibold", red ? "text-danger-700" : "text-cl-charcoal")}>{label}</b>
        {value !== undefined && value !== null && value !== "" && <span className="text-[13px] text-cl-slate">{value}</span>}
      </span>
      {tag && <Tag tone={tagTone}>{tag}</Tag>}
      {trailing}
      {(onClick || href) && <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-cl-slate" />}
    </>
  );
  const dataAttrs = Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]));
  const action = "focus-ring hover:bg-cl-cloud disabled:cursor-not-allowed disabled:opacity-60";
  return (
    <li className="border-b border-cl-line last:border-b-0">
      {onClick ? (
        <button type="button" onClick={onClick} disabled={disabled} aria-label={ariaLabel} className={cn(ROW, action)} {...dataAttrs}>
          {inner}
        </button>
      ) : href && full ? (
        <a href={href} aria-label={ariaLabel} className={cn(ROW, action)} {...dataAttrs}>
          {inner}
        </a>
      ) : href ? (
        <Link href={href} aria-label={ariaLabel} className={cn(ROW, action)} {...dataAttrs}>
          {inner}
        </Link>
      ) : (
        <div className={ROW} {...dataAttrs}>
          {inner}
        </div>
      )}
    </li>
  );
}

/** a pill button style (popups) */
export const btn = "focus-ring inline-flex min-h-11 items-center justify-center rounded-control border border-cl-line bg-cl-white px-[18px] text-body-sm font-semibold text-cl-charcoal hover:bg-cl-cloud disabled:cursor-not-allowed disabled:opacity-45";
export const btnPrimary = "focus-ring inline-flex min-h-11 items-center justify-center rounded-control border border-cl-blue bg-cl-blue px-[18px] text-body-sm font-semibold text-white hover:bg-cl-blue-hover disabled:cursor-not-allowed disabled:opacity-45";
export const btnDanger = "focus-ring inline-flex min-h-11 items-center justify-center rounded-control border border-danger-700 bg-danger-700 px-[18px] text-body-sm font-semibold text-white hover:bg-danger-800 disabled:cursor-not-allowed disabled:opacity-45";
/** a choice in a popup (one of several, aria-pressed) */
export const opt = (on: boolean) =>
  cn("focus-ring flex min-h-[46px] w-full items-center gap-2.5 rounded-control border px-3.5 py-3 text-left text-body-sm disabled:cursor-not-allowed disabled:opacity-50", on ? "border-cl-blue bg-cl-blue-tint font-semibold text-cl-blue-text" : "border-cl-line text-cl-charcoal hover:bg-cl-cloud");
export const inputCls = "focus-ring min-h-[46px] w-full rounded-control border border-cl-line bg-cl-cloud px-3 text-base text-cl-charcoal focus:border-cl-blue";
export const fieldLabel = "mb-1.5 block text-[13.5px] font-semibold text-cl-charcoal";
export const hint = "mt-1.5 text-[12.5px] text-cl-slate";
