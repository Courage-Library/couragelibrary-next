import type { Metadata } from "next";
import { ArrowUpRight } from "lucide-react";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Container, Section } from "@/components/ui/layout";
import { siteConfig } from "@/config/site";
import { FEATURED, FEATURED_COPY as T, featuredDate, featuredHref } from "@/content/featured";
import { constructMetadata } from "@/lib/seo/metadata";

/**
 * LANDING-2 §4 /featured: where Courage Library has been featured (content/featured.ts). Static; indexable; in the
 * sitemap. Each card links out (https only, new tab, rel="noopener noreferrer"); no embed, no third-party script or
 * image on load — a card without an owner-supplied static thumbnail shows the brand gradient.
 */
export const metadata: Metadata = constructMetadata({ title: T.metaTitle, description: T.metaDescription, canonicalUrl: "/featured" });

export default function FeaturedPage() {
  const entries = FEATURED.map((e) => ({ ...e, href: featuredHref(e.url), when: featuredDate(e.date) })).filter((e) => e.href);
  return (
    <>
      <section aria-labelledby="page-title" className="border-b border-line bg-gradient-to-b from-primary-50 to-canvas">
        <Container className="flex flex-col items-start gap-4 py-10 lg:py-14">
          <Breadcrumb items={[{ label: "Home", href: "/" }, { label: T.crumb }]} structuredDataBaseUrl={siteConfig.url} />
          <h1 id="page-title" className="max-w-3xl text-h1 font-bold tracking-tight text-fg">
            {T.titleA} <span className="font-semibold text-fg-secondary">{T.titleB}</span>
          </h1>
          <p className="max-w-2xl text-body-lg text-fg-secondary">{T.lead}</p>
        </Container>
      </section>
      <Section aria-label={T.crumb} spacing="compact">
        <Container>
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" data-featured-list="">
            {entries.map((e) => (
              <li key={e.url}>
                <a
                  href={e.href!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="focus-ring group flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface transition-shadow duration-120 hover:shadow-e2"
                  data-featured-entry={e.type}
                >
                  {e.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={e.thumbnail} alt="" width={640} height={360} loading="lazy" decoding="async" className="aspect-video w-full object-cover" />
                  ) : (
                    <span aria-hidden="true" className="flex aspect-video w-full items-end p-5 text-body-lg font-semibold text-fg-inverse" style={{ background: "var(--cl-band)" }}>
                      {e.outlet}
                    </span>
                  )}
                  <span className="flex flex-1 flex-col gap-2 p-5">
                    <span className="flex flex-wrap items-center gap-2 text-caption text-fg-secondary">
                      <span className="rounded-full bg-primary-50 px-2.5 py-0.5 font-semibold text-primary-700">{T.types[e.type]}</span>
                      <span className="font-semibold text-fg">{e.outlet}</span>
                      {e.when && <time dateTime={e.date!}>{e.when}</time>}
                    </span>
                    <span className="text-body-lg font-semibold text-fg">{e.title}</span>
                    <span className="mt-auto inline-flex items-center gap-1 pt-2 text-body-sm font-semibold text-primary-700">
                      {T.open[e.type]}
                      <ArrowUpRight aria-hidden="true" className="size-4" />
                      <span className="sr-only">{T.newTab}</span>
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Container>
      </Section>
    </>
  );
}
