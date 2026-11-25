import { ButtonLink } from "@/components/ui/button";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Container, Section } from "@/components/ui/layout";
import { siteConfig } from "@/config/site";
import type { FeaturePageCopy } from "@/content/feature-pages";
import type { StartLink } from "@/lib/nav/visitor-nav";

/**
 * LANDING-2 §5: one public feature page (/features/mistake-vault, /features/memory-lock). Server component, cached with
 * the public shell (no cookie / header read). Both CTAs are in the HTML; the pre-paint <html data-auth> hint shows one:
 * a visitor gets the start action (Start free, or Explore exams while sign-up is closed), a signed-in student the real
 * feature. The product snippet is illustrative, static and aria-hidden (labelled "Example").
 */
export function FeaturePage({ t, start }: { t: FeaturePageCopy; start: StartLink }) {
  return (
    <>
      <section aria-labelledby="page-title" className="border-b border-line bg-gradient-to-b from-primary-50 to-canvas" data-feature-page={t.slug}>
        <Container className="flex flex-col items-start gap-5 py-10 lg:py-16">
          <Breadcrumb items={[{ label: "Home", href: "/" }, { label: t.name }]} structuredDataBaseUrl={siteConfig.url} />
          <h1 id="page-title" className="max-w-3xl text-h1 font-bold tracking-tight text-fg">
            {t.titleA} <span className="font-semibold text-fg-secondary">{t.titleB}</span>
          </h1>
          <p className="max-w-2xl text-body-lg text-fg-secondary">{t.lead}</p>
          <div className="flex flex-wrap gap-3">
            <ButtonLink href={start.href} className="auth-out" data-feature-start="">
              {start.label}
            </ButtonLink>
            <ButtonLink href={t.appHref} className="auth-in" data-feature-open="">
              {t.open}
            </ButtonLink>
          </div>
        </Container>
      </section>
      <Section aria-labelledby="feature-benefits" spacing="compact">
        <Container className="grid items-start gap-8 lg:grid-cols-12">
          <div className="flex flex-col gap-4 lg:col-span-7">
            <h2 id="feature-benefits" className="text-h2 font-bold tracking-tight text-fg">
              {t.benefitsHeading}
            </h2>
            <ul className="flex flex-col gap-3">
              {t.benefits.map((b) => (
                <li key={b.title} className="rounded-card border border-line bg-surface p-5">
                  <h3 className="text-body-lg font-semibold text-fg">{b.title}</h3>
                  <p className="mt-1 text-body-sm text-fg-secondary">{b.text}</p>
                </li>
              ))}
            </ul>
          </div>
          <figure aria-hidden="true" className="flex flex-col gap-2 lg:col-span-5" data-feature-example="">
            <figcaption className="text-caption font-semibold uppercase tracking-wide text-fg-secondary">{t.exampleLabel}</figcaption>
            <div className="rounded-card border border-line bg-surface p-4 shadow-e1">
              <p className="mb-2 text-body-sm font-semibold text-fg">{t.example.heading}</p>
              <ul className="flex flex-col divide-y divide-line">
                {t.example.rows.map((r) => (
                  <li key={r.topic} className="flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block text-body-sm font-semibold text-fg">{r.topic}</span>
                      <span className="block text-caption text-fg-secondary">{r.note}</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-primary-50 px-2.5 py-0.5 text-caption font-semibold text-primary-700">{r.tag}</span>
                  </li>
                ))}
              </ul>
            </div>
          </figure>
        </Container>
      </Section>
    </>
  );
}
