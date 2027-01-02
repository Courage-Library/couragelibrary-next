import Link from "next/link";
import { Children, type ReactNode } from "react";
import "./student-ui.css";

/**
 * UI-0 FOUNDATION — the register-style list (dividers, not a card grid). <RowList> with <Row> children; a list with no
 * rows renders nothing (no empty frame). <RowCard> is the ONE bordered row for a single next step. <SectionHead> is the
 * quiet label above a list, with an optional link on the right. Server components.
 */
export function SectionHead({ id, title, link }: { id?: string; title: string; link?: { href: string; label: string } }) {
  return (
    <div className="sui-section-head">
      <h2 className="sui-section-title" id={id}>
        {title}
      </h2>
      {link && <Link href={link.href}>{link.label}</Link>}
    </div>
  );
}

export function RowList({ label, labelledBy, children }: { label?: string; labelledBy?: string; children?: ReactNode }) {
  const rows = Children.toArray(children).filter(Boolean);
  if (!rows.length) return null;
  return (
    <ul className="sui-rows" aria-label={label} aria-labelledby={labelledBy} data-row-list="">
      {rows}
    </ul>
  );
}

export interface RowProps {
  title: string;
  meta?: string | null;
  /** the whole row opens this (then a chevron shows unless `end` is given) */
  href?: string;
  /** right slot: one button, chip, rail or link */
  end?: ReactNode;
}

function RowBody({ title, meta }: Pick<RowProps, "title" | "meta">) {
  return (
    <span className="sui-row-text">
      <span className="sui-row-title">{title}</span>
      {meta ? <span className="sui-row-meta">{meta}</span> : null}
    </span>
  );
}

export function Row({ title, meta, href, end }: RowProps) {
  if (!title) return null;
  return (
    <li className="sui-row" data-row="">
      {href ? (
        <Link className="sui-row-link" href={href}>
          <RowBody title={title} meta={meta} />
          {end ? null : (
            <span className="sui-chevron" aria-hidden="true">
              ›
            </span>
          )}
        </Link>
      ) : (
        <RowBody title={title} meta={meta} />
      )}
      {end ? <span className="sui-row-end">{end}</span> : null}
    </li>
  );
}

export function RowCard({ title, meta, end }: Omit<RowProps, "href">) {
  if (!title) return null;
  return (
    <div className="sui-row-card" data-row-card="">
      <RowBody title={title} meta={meta} />
      {end ? <span className="sui-row-end">{end}</span> : null}
    </div>
  );
}
