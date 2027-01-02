import Link from "next/link";
import { Children, type ReactNode } from "react";

/**
 * UI-3 (owner decision, 2 Jan 2027, ROUTE-JS-BUDGET) — the practice chooser's copies of the UI-0 button / list pieces.
 * Same markup and data hooks as components/student/buttons.tsx and row-list.tsx (data-student-button, data-row-list,
 * data-row, data-row-card), styled by chooser.module.css through those attributes under its .page class — so this page
 * ships no student-ui class map (Next ships a CSS Module's whole map as JS with a server page: 637 B here; /practice had
 * 324 B of room). Switch back to the UI-0 components when UI-CSS-MAP-WEIGHT lands (docs/ops/BACKLOG.md). Server only.
 */
export function ChooserButton({ kind, href, children }: { kind: "primary" | "secondary"; href: string; children: ReactNode }) {
  return (
    <Link href={href} data-student-button={kind}>
      {children}
    </Link>
  );
}

export function SectionHead({ id, title }: { id?: string; title: string }) {
  return (
    <div data-section-head="">
      <h2 id={id}>{title}</h2>
    </div>
  );
}

export function RowList({ label, labelledBy, children }: { label?: string; labelledBy?: string; children?: ReactNode }) {
  const rows = Children.toArray(children).filter(Boolean);
  if (!rows.length) return null;
  return (
    <ul aria-label={label} aria-labelledby={labelledBy} data-row-list="">
      {rows}
    </ul>
  );
}

export function RowText({ title, meta }: { title: string; meta?: string | null }) {
  return (
    <span data-row-text="">
      <span data-row-title="">{title}</span>
      {meta ? <span data-row-meta="">{meta}</span> : null}
    </span>
  );
}

export function Row({ title, meta, href }: { title: string; meta?: string | null; href: string }) {
  if (!title) return null;
  return (
    <li data-row="">
      <Link href={href} data-row-link="">
        <RowText title={title} meta={meta} />
        <span data-row-chevron="" aria-hidden="true">
          ›
        </span>
      </Link>
    </li>
  );
}

export function RowCard({ title, meta, end }: { title: string; meta?: string | null; end?: ReactNode }) {
  if (!title) return null;
  return (
    <div data-row-card="">
      <RowText title={title} meta={meta} />
      {end ? <span data-row-end="">{end}</span> : null}
    </div>
  );
}
