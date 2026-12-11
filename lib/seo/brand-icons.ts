/**
 * ICONS-1 (decision 132, was SEO-1): the site icons are generated from the logo mark SVG by
 * scripts/brand/generate-site-icons.cjs into public/icons/ — white tiles, never the transparent suite files. Static
 * files: no redirect, no database read. One source for the page metadata (EN and /hi) and the web manifest; the root
 * /favicon.ico and /apple-touch-icon.png are byte-identical copies. Gated by scripts/test_icons1.cjs + test_seo1.cjs.
 *
 * The logo suite (public/brand/courage-library-logo-suite) stays as the brand asset; the /brand/icon/[size] route
 * (HOME-1: an uploaded square mark) stays for links that still point at it.
 */
export const BRAND_SUITE = "/brand/courage-library-logo-suite";
export const ICONS_DIR = "/icons";

export const SITE_ICONS = {
  icon: [
    // tab icons: white rounded tile (favicon.ico = 16 + 32 + 48; /favicon.ico is outside the middleware matcher)
    { url: `${ICONS_DIR}/favicon.svg`, type: "image/svg+xml" },
    { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
    { url: `${ICONS_DIR}/favicon-16.png`, sizes: "16x16", type: "image/png" },
    { url: `${ICONS_DIR}/favicon-32.png`, sizes: "32x32", type: "image/png" },
    // Google search result icons: solid white square (Google crops its own circle)
    { url: `${ICONS_DIR}/favicon-48.png`, sizes: "48x48", type: "image/png" },
    { url: `${ICONS_DIR}/favicon-96.png`, sizes: "96x96", type: "image/png" },
    { url: `${ICONS_DIR}/favicon-144.png`, sizes: "144x144", type: "image/png" },
  ],
  apple: { url: `${ICONS_DIR}/apple-touch-icon-180.png`, sizes: "180x180", type: "image/png" },
} as const;

export const MANIFEST_ICONS = [
  { src: `${ICONS_DIR}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
  { src: `${ICONS_DIR}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
  { src: `${ICONS_DIR}/icon-512-maskable.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
] as const;

/** The Organization logo for structured data: the square mark (Google: at least 112 × 112, square works everywhere). */
export const ORGANIZATION_LOGO_PATH = `${BRAND_SUITE}/png/mark-512.png`;
