import { RefreshCw } from "@/components/icons/server-lucide";
import { Container } from "@/components/ui/layout";

/**
 * RESIL-ACCESS R16 (owner 31 Dec 2026, D5): the central access check did not answer (error / timeout), so the item stays
 * locked — but it is NOT called Pro: no price, no /billing or /pricing link, one honest retry. Server-only markup, no client
 * JS: "Try again" is a plain link to the current URL (href="" reloads the page, query string kept).
 */
const RETRY_CLASS =
  "focus-ring inline-flex min-h-12 items-center gap-2 rounded-control border border-line bg-surface px-5 text-body-sm font-semibold text-fg hover:bg-ink-50";

/** In-page panel (a lesson body, a deck notice): replaces the Pro lock panel when the answer is "unknown". */
export function AccessUnknownPanel({ what = "this lesson", headingLevel = 2 }: { what?: string; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 3 ? "h3" : "h2";
  return (
    <section role="status" className="flex flex-col items-center gap-3 rounded-card border border-line bg-surface-sunken p-6 text-center" data-access-unknown="">
      <RefreshCw aria-hidden="true" className="size-6 text-fg-secondary" />
      <H className="text-h3 font-semibold text-fg">We couldn&apos;t check your access</H>
      <p className="text-body text-fg-secondary">Our server didn&apos;t answer in time, so {what} can&apos;t open right now. This is usually temporary.</p>
      <a href="" className={RETRY_CLASS} data-access-retry="">
        <RefreshCw aria-hidden="true" className="size-4" />
        Try again
      </a>
    </section>
  );
}

/** Whole-page version for a Pro feature page (Memory Lock, Performance): the page's one h1, then the retry. */
export function AccessUnknownPage({ feature }: { feature: string }) {
  return (
    <Container className="py-12">
      <div data-access-unknown-page="" className="mx-auto flex max-w-prose flex-col items-center gap-3 text-center">
        <span aria-hidden="true" className="text-fg-secondary">
          <RefreshCw />
        </span>
        <h1 className="text-h1 font-bold text-fg">We couldn&apos;t open {feature}</h1>
        <p className="text-body text-fg-secondary">Our server didn&apos;t answer in time when we checked your access. This is usually temporary.</p>
        <a href="" className={RETRY_CLASS} data-access-retry="">
          <RefreshCw aria-hidden="true" className="size-4" />
          Try again
        </a>
      </div>
    </Container>
  );
}
