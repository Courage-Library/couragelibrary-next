/**
 * OG-IMAGE-1 (owner-approved design "B1 · Sharper product proof", 2026-12-10) — the site's DEFAULT share title and the
 * copy of the default share image (Open Graph + Twitter, 1200 × 630). Used for couragelibrary.in and for every page
 * without its own image; exam / category pages keep their own card (lib/og/og-card.tsx).
 *
 * The image is rendered from `card` by scripts/og/render-default-share.cjs (a real browser, the site's own Poppins /
 * Inter files) into public/og/default-share.png, served by app/opengraph-image.tsx. Change any text here → run that
 * script again; scripts/test_og_image1.cjs fails while the PNG is stale.
 *
 * Rules (OG-IMAGE-1 gate): no "Free", no "mock tests", no exam-specific (SSC-only) wording; the card shows SAMPLE data,
 * so the word "Example" stays on it.
 */

export const DEFAULT_SHARE = {
  /** og:title / twitter:title of "/" and of every page without its own title; the description is siteConfig.description */
  title: "Courage Library — Know exactly where you lose marks",
  /** alt text of the image itself (what a screen reader hears when the card is shown) */
  imageAlt: "Courage Library — Know exactly where you lose marks. An example result card: 124 out of 200, four weak topics, and the next topic to learn.",
  card: {
    brand: "Courage Library",
    headline: ["Know exactly", "where you", "lose marks"],
    subline: "…and what to learn next.",
    pill: "Government Exams · couragelibrary.in",
    resultLabel: "Example result",
    score: "124 / 200",
    weakChip: "4 weak topics",
    rows: [
      { topic: "Percentage", pct: 38, weak: true },
      { topic: "Syllogism", pct: 52, weak: false },
      { topic: "Reading Comprehension", pct: 61, weak: false },
      { topic: "Indian Polity", pct: 74, weak: false },
    ],
    cta: "Learn Percentage next →",
  },
} as const;
