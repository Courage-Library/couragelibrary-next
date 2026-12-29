/**
 * CA-8.3 — SEO for the student Current Affairs pages (hub, day, story), as pure builders (gated by
 * scripts/test_ca8_3.cjs: shape, canonical, noindex, dates, negative controls).
 *
 *  - canonical: hub /current-affairs · day /current-affairs/date/<YYYY-MM-DD> · story /current-affairs/<slug>
 *  - a day with no published story, a failed read and an invalid date are noindex (and list no ItemList)
 *  - NewsArticle: datePublished = the first published version, dateModified = the current published version (a
 *    correction publishes a new version, so dateModified moves; it is never before datePublished). A missing date is
 *    left out — never "now" (the sitemap rule of lib/seo/ca-sitemap.ts).
 *  - image: the story's own generated share card (app/(site)/current-affairs/[slug]/opengraph-image.tsx)
 *  - only stories that passed isRenderableStory ever reach these builders (drafts are never described or listed)
 */
import { siteConfig } from "@/config/site";
import { breadcrumbListItems } from "@/lib/seo/jsonld";
import { ORGANIZATION_LOGO_PATH } from "@/lib/seo/brand-icons";
import { seoDescription } from "@/lib/seo/metadata";
import { versionedOgImage } from "@/lib/seo/og-version";
import { categoryLabel, dayLabel, teaserOf } from "@/lib/current-affairs/student-view";

export const CA_HUB_PATH = "/current-affairs";
export const caDayPath = (date: string) => `/current-affairs/date/${date}`;
export const caMonthPath = (month: string) => `/current-affairs/month/${month}`;
export const caStoryPath = (slug: string) => `/current-affairs/${encodeURIComponent(slug)}`;
export const caStoryImagePath = (slug: string) => `${caStoryPath(slug)}/opengraph-image`;

/** Google shows at most 110 characters of a NewsArticle headline. */
export const NEWS_HEADLINE_MAX = 110;

export type SeoStory = {
  slug: string;
  newsDate: string;
  category: string;
  headline: string;
  keyPoints: string[];
  summaryMd: string;
  exams?: string[];
  firstPublishedAt?: string | null;
  publishedAt?: string | null;
};

const abs = (p: string, base: string = siteConfig.url) => new URL(p, `${base}/`).toString();
const validIso = (s: string | null | undefined): string | null => {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function cutHeadline(h: string): string {
  const t = h.replace(/\s+/g, " ").trim();
  if (t.length <= NEWS_HEADLINE_MAX) return t;
  const cut = t.slice(0, NEWS_HEADLINE_MAX - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > 60 ? cut.slice(0, sp) : cut).replace(/[\s,;:.–—-]+$/, "")}…`;
}

/** The story's description: its key points in order (clamped to 160 at a word), else the summary text. */
export function storyDescription(s: Pick<SeoStory, "keyPoints" | "summaryMd" | "headline">): string {
  const text = s.keyPoints.length ? s.keyPoints.join(" ") : teaserOf([], s.summaryMd);
  return seoDescription(text || s.headline);
}

/** datePublished / dateModified for a story: first publication and its current version; modified ≥ published. */
export function storyDates(s: Pick<SeoStory, "firstPublishedAt" | "publishedAt">): { published: string | null; modified: string | null } {
  const published = validIso(s.firstPublishedAt) ?? validIso(s.publishedAt);
  let modified = validIso(s.publishedAt) ?? published;
  if (published && modified && modified < published) modified = published;
  return { published, modified };
}

export type CaPageMeta = {
  title: string;
  description: string;
  canonicalUrl?: string;
  noIndex: boolean;
  ogType: "website" | "article";
  ogImage?: string;
  publishedTime?: string;
  modifiedTime?: string;
};

export function storyMeta(s: SeoStory): CaPageMeta {
  const { published, modified } = storyDates(s);
  return {
    title: s.headline,
    description: storyDescription(s),
    canonicalUrl: caStoryPath(s.slug),
    noIndex: false,
    ogType: "article",
    ogImage: caStoryImagePath(s.slug),
    ...(published ? { publishedTime: published } : {}),
    ...(modified ? { modifiedTime: modified } : {}),
  };
}

/** A day page: indexed only when it holds at least one published story and the read worked. */
export function dayMeta(date: string, count: number, state: "ok" | "empty" | "error" | "invalid"): CaPageMeta {
  const label = dayLabel(date);
  if (state === "invalid") return { title: "Current Affairs", description: siteConfig.description, noIndex: true, ogType: "website" };
  const indexable = state === "ok" && count > 0;
  return {
    title: `Current Affairs ${label}`,
    description: indexable
      ? seoDescription(`${count} verified current affairs ${count === 1 ? "story" : "stories"} for ${label}, with key facts, sources and the exams each one matters for.`)
      : `No current affairs stories are published for ${label}.`,
    canonicalUrl: caDayPath(date),
    noIndex: !indexable,
    ogType: "website",
  };
}

export function newsArticleJsonLd(s: SeoStory, base: string = siteConfig.url): Record<string, unknown> {
  const { published, modified } = storyDates(s);
  const url = abs(caStoryPath(s.slug), base);
  return {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: cutHeadline(s.headline),
    description: storyDescription(s),
    url,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    image: [versionedOgImage(abs(caStoryImagePath(s.slug), base), base)],
    ...(published ? { datePublished: published } : {}),
    ...(modified ? { dateModified: modified } : {}),
    articleSection: categoryLabel(s.category),
    inLanguage: "en-IN",
    ...(s.exams && s.exams.length ? { keywords: s.exams.join(", ") } : {}),
    author: { "@type": "Organization", name: siteConfig.name, url: base },
    publisher: { "@type": "Organization", name: siteConfig.name, logo: { "@type": "ImageObject", url: abs(ORGANIZATION_LOGO_PATH, base) } },
  };
}

/** ItemList of the stories shown on a day / the hub (in page order). Null for an empty list (nothing to describe). */
export function storyItemListJsonLd(name: string, stories: ReadonlyArray<Pick<SeoStory, "slug" | "headline">>, base: string = siteConfig.url): Record<string, unknown> | null {
  if (!stories.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name,
    numberOfItems: stories.length,
    itemListElement: stories.map((s, i) => ({ "@type": "ListItem", position: i + 1, url: abs(caStoryPath(s.slug), base), name: cutHeadline(s.headline) })),
  };
}

export function caBreadcrumbJsonLd(items: ReadonlyArray<{ label: string; href?: string }>, base: string = siteConfig.url): Record<string, unknown> {
  return { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: breadcrumbListItems(items, base) };
}

export const hubCrumbs = () => [{ label: "Home", href: "/" }, { label: "Current Affairs", href: CA_HUB_PATH }];
export const dayCrumbs = (date: string) => [{ label: "Home", href: "/" }, { label: "Current Affairs", href: CA_HUB_PATH }, { label: dayLabel(date), href: caDayPath(date) }];
export const storyCrumbs = (s: Pick<SeoStory, "newsDate" | "headline" | "slug">) => [...dayCrumbs(s.newsDate), { label: s.headline, href: caStoryPath(s.slug) }];
