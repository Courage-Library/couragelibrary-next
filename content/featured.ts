/**
 * LANDING-2 §4 /featured (owner decision D5, 2026-11-25): where Courage Library has been featured. A typed list — add an
 * entry here when coverage grows. Rules (gated by scripts/test_landing2.cjs):
 *   - url: https only, opened in a new tab with rel="noopener noreferrer"; no third-party embed or script on load
 *   - date: ISO yyyy-mm-dd the owner confirmed; an entry without a date shows none (never a guessed date)
 *   - thumbnail: a static file under /public only (the owner supplies them); without one the card shows the brand
 *     gradient (no download from the outlet, no YouTube thumbnail hot-link)
 */
export type FeaturedType = "article" | "podcast" | "video";

export interface FeaturedEntry {
  title: string;
  outlet: string;
  type: FeaturedType;
  /** ISO yyyy-mm-dd, owner-confirmed; null → no date shown */
  date: string | null;
  url: string;
  /** a static file in /public (e.g. "/featured/hypetrics.webp"); absent → brand-gradient card */
  thumbnail?: string;
}

export const FEATURED: readonly FeaturedEntry[] = [
  {
    title: "50 Companies Making Their Move Forward",
    outlet: "Hypetrics Forward Tracker",
    type: "article",
    date: "2026-09-06",
    url: "https://hypetrics.com/forward-tracker/50-companies-making-their-move-forward/",
  },
  {
    title: "The Courage Library pitch",
    outlet: "Founders Jockey",
    type: "podcast",
    date: "2026-10-14",
    url: "https://www.youtube.com/watch?v=F56SrPUWiRI",
  },
];

export const FEATURED_COPY = {
  metaTitle: "Featured in the news",
  metaDescription: "Where Courage Library has been featured: articles, podcasts and videos about our free exam preparation platform.",
  crumb: "Featured",
  titleA: "Featured",
  titleB: "in the news",
  lead: "Articles, podcasts and videos about Courage Library. Each link opens on the outlet's own site.",
  types: { article: "Article", podcast: "Podcast", video: "Video" } as Record<FeaturedType, string>,
  open: { article: "Read the article", podcast: "Watch the podcast", video: "Watch the video" } as Record<FeaturedType, string>,
  newTab: "(opens in a new tab)",
} as const;

/** "6 September 2026" (en-IN); null for a missing / malformed date (never a guessed one) */
export function featuredDate(iso: string | null): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return null;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** only an https URL is ever linked */
export function featuredHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}
