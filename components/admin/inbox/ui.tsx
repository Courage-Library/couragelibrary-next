import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { tileClass, tileLabelClass, tileNoteClass, tileNumberClass } from "@/components/admin/studio/studio-page";

/**
 * ADMIN-UX-13 (item 149 / item 150 / item 151): the small shared pieces of Students, Reports & support and Feedback — filter chips
 * (text + count, pressed state never colour alone), count cards ("Not available" instead of a guess), plan / role tags,
 * initials, blue bars (no amber — BRAND-1 B-08), the in-page confirm, and the empty state. Server-safe (no hooks).
 * Sentence case everywhere; targets ≥ 40 px (chips) / 48 px (buttons, fields).
 */
export function chipClass(on: boolean) {
  return cn(
    "focus-ring inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-body-sm transition-colors duration-120 ease-standard",
    on
      ? "border-cl-blue bg-cl-blue-tint font-semibold text-cl-blue-text"
      : "border-cl-line bg-cl-white font-medium text-cl-charcoal hover:bg-cl-cloud",
  );
}

export const chipRow = "flex min-w-0 max-w-full gap-2 overflow-x-auto overscroll-x-contain pb-1";

function ChipCount({ n }: { n?: number | null }) {
  if (n === undefined) return null;
  return (
    <span className="text-caption tabular-nums opacity-90" data-chip-count="">
      {n === null ? "—" : n}
    </span>
  );
}

/** a filter that changes the URL (server pages) */
export function ChipLink({ href, on, label, count }: { href: string; on: boolean; label: string; count?: number | null }) {
  return (
    <Link href={href} aria-current={on ? "true" : undefined} className={chipClass(on)} data-chip="" scroll={false}>
      {label}
      <ChipCount n={count} />
    </Link>
  );
}

/** a filter held in page state (client lists) */
export function ChipButton({ on, label, count, onClick }: { on: boolean; label: string; count?: number | null; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={chipClass(on)} data-chip="">
      {label}
      <ChipCount n={count} />
    </button>
  );
}

export const panelCard = "rounded-card border border-cl-line bg-cl-white";

/** a count card: a number, or "Not available" — never an undercount. ADMIN-CONSISTENCY-1: the shared Syllabus tile
 * (number on top, sentence-case label below, the hint as its small line). */
export function CountCard({ label, value, hint }: { label: string; value: number | null; hint?: string }) {
  return (
    <div className={tileClass()} data-count-card="">
      {value === null ? (
        <span className="text-body font-semibold text-cl-slate" data-count-na="">
          Not available
        </span>
      ) : (
        <span className={tileNumberClass}>{value.toLocaleString("en-IN")}</span>
      )}
      <span className={tileLabelClass}>{label}</span>
      {hint && <span className={tileNoteClass}>{hint}</span>}
    </div>
  );
}

const TAG = "inline-flex items-center whitespace-nowrap rounded-badge border px-2 py-0.5 text-caption font-semibold";
export function PlanTag({ plan }: { plan: "pro" | "free" }) {
  return plan === "pro" ? (
    <span className={cn(TAG, "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text")} data-plan-tag="pro">
      Pro
    </span>
  ) : (
    <span className={cn(TAG, "border-cl-line bg-cl-cloud text-cl-slate")} data-plan-tag="free">
      Free
    </span>
  );
}

/** Staff / Admin only — a student has no role tag */
export function RoleTag({ role }: { role: string }) {
  if (role !== "staff" && role !== "admin") return null;
  return (
    <span className={cn(TAG, "border-cl-line bg-cl-white text-cl-charcoal")} data-role-tag={role}>
      {role === "admin" ? "Admin" : "Staff"}
    </span>
  );
}

export function TestTag() {
  return <span className={cn(TAG, "border-cl-line bg-cl-cloud text-cl-slate")}>Test account</span>;
}

export function Initials({ text, size = "md" }: { text: string; size?: "md" | "lg" }) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 place-items-center rounded-full bg-cl-blue-tint font-semibold text-cl-blue-text", size === "lg" ? "size-12 text-body" : "size-9 text-caption")}
    >
      {text}
    </span>
  );
}

/** a labelled blue bar; rows with 0 are folded by the caller (FoldedBars) */
export function BarRow({ label, count, max, total }: { label: string; count: number; max: number; total?: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((count / max) * 100)) : 0;
  return (
    <li className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-body-sm" data-bar-row="">
      <span className="truncate text-cl-charcoal">{label}</span>
      <span className="h-2.5 rounded-full bg-cl-cloud" aria-hidden="true">
        <span className="block h-2.5 rounded-full bg-cl-blue" style={{ width: `${pct}%` }} />
      </span>
      <span className="tabular-nums font-semibold text-cl-charcoal">
        {count}
        {total ? <span className="ml-1 font-normal text-cl-slate">({Math.round((count / total) * 100)}%)</span> : null}
      </span>
    </li>
  );
}

/** bars with the zero rows folded into one line ("Also: … — 0") */
export function FoldedBars({ rows, total, label }: { rows: Array<{ label: string; count: number }>; total?: number; label: string }) {
  const shown = rows.filter((r) => r.count > 0);
  const zero = rows.filter((r) => r.count === 0);
  const max = Math.max(0, ...shown.map((r) => r.count));
  return (
    <div className="flex flex-col gap-2" data-folded-bars="">
      {shown.length === 0 ? (
        <p className="text-body-sm text-cl-slate">No responses yet.</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={label}>
          {shown.map((r) => (
            <BarRow key={r.label} label={r.label} count={r.count} max={max} total={total} />
          ))}
        </ul>
      )}
      {zero.length > 0 && shown.length > 0 && (
        <p className="text-caption text-cl-slate" data-folded-zero="">
          No responses: {zero.map((r) => r.label).join(", ")}
        </p>
      )}
    </div>
  );
}

export function EmptyState({ title = "Nothing waiting", children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-12 text-center" data-empty-state="">
      <p className="text-body font-semibold text-cl-charcoal">{title}</p>
      {children && <p className="max-w-sm text-body-sm text-cl-slate">{children}</p>}
    </div>
  );
}

/** a row of label / value pairs (panel sections) */
export function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-4 gap-y-2 text-body-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-cl-slate">{k}</dt>
          <dd className="min-w-0 break-words font-medium text-cl-charcoal">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PanelSection({ title, children, ...data }: { title: string; children: ReactNode } & { [k: `data-${string}`]: string }) {
  return (
    <section className="flex flex-col gap-3 border-b border-cl-line py-4 last:border-b-0" {...data}>
      <h3 className="text-body font-semibold text-cl-charcoal">{title}</h3>
      {children}
    </section>
  );
}
