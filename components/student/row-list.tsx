import Link from "next/link";
import { Children, type ReactNode } from "react";
import s from "./student-ui.module.css";

/**
 * UI-0 FOUNDATION — the register-style list (dividers, not a card grid). <RowList> with <Row> children; a list with no
 * rows renders nothing (no empty frame). <RowCard> is the ONE bordered row for a single next step. <SectionHead> is the
 * quiet label above a list, with an optional link on the right. Server components.
 */
export function SectionHead({ id, title, link }: { id?: string; title: string; link?: { href: string; label: string } }) {
  return (
    <div className={s.sectionHead}>
      <h2 className={s.sectionTitle} id={id}>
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
    <ul className={s.rows} aria-label={label} aria-labelledby={labelledBy} data-row-list="">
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
    <span className={s.rowText}>
      <span className={s.rowTitle}>{title}</span>
      {meta ? <span className={s.rowMeta}>{meta}</span> : null}
    </span>
  );
}

export function Row({ title, meta, href, end }: RowProps) {
  if (!title) return null;
  return (
    <li className={s.row} data-row="">
      {href ? (
        <Link className={s.rowLink} href={href}>
          <RowBody title={title} meta={meta} />
          {end ? null : (
            <span className={s.chevron} aria-hidden="true">
              ›
            </span>
          )}
        </Link>
      ) : (
        <RowBody title={title} meta={meta} />
      )}
      {end ? <span className={s.rowEnd}>{end}</span> : null}
    </li>
  );
}

export function RowCard({ title, meta, end }: Omit<RowProps, "href">) {
  if (!title) return null;
  return (
    <div className={s.rowCard} data-row-card="">
      <RowBody title={title} meta={meta} />
      {end ? <span className={s.rowEnd}>{end}</span> : null}
    </div>
  );
}
