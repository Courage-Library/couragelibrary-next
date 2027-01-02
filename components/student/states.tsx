import Link from "next/link";
import { SecondaryButton } from "./buttons";
import "./student-ui.css";

/**
 * UI-0 FOUNDATION — honest states. Empty, error and "not built yet" are three different things:
 *   EmptyState    real data, none yet: what it is + WHEN it will appear + at most one quiet action (no dashed box)
 *   SectionError  this section's read failed: only this section says so, with Retry (a plain link — no script); the
 *                 rest of the page keeps working
 *   (not built)   render nothing — a section whose feature does not exist is hidden, never faked
 */
export function EmptyState({ title, when, action, headingLevel = 3 }: { title: string; when: string; action?: { href: string; label: string } | null; headingLevel?: 2 | 3 }) {
  if (!title || !when) return null;
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className="sui-empty" data-empty-state="">
      <H className="sui-empty-title">{title}</H>
      <p className="sui-empty-text">{when}</p>
      {action ? (
        <span className="sui-empty-action">
          <SecondaryButton href={action.href}>{action.label}</SecondaryButton>
        </span>
      ) : null}
    </div>
  );
}

export function SectionError({ what, retryHref }: { what: string; retryHref: string }) {
  if (!what || !retryHref) return null;
  return (
    <p className="sui-section-error" role="status" data-section-error="">
      <span>{`Couldn’t load ${what}.`}</span>
      <Link className="sui-retry" href={retryHref} prefetch={false}>
        Retry
      </Link>
    </p>
  );
}
