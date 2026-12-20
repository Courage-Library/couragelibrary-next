/**
 * Brand colours for places CSS variables cannot reach: the `theme-color` meta tag, the web manifest and the admin
 * AI image brief (plain text). DESIGN-V2-1 P1 (owner 19 Dec 2026): palette v3 — cl-blue primary, ocean / soft-blue accent, charcoal ink, no yellow
 * (the admin UI keeps palette B in CSS only; nothing here is admin-only). Every value here must equal its design token
 * in app/globals.css; the design ratchet (R-7) and scripts/test_brand1.cjs fail if they drift. This file and the token
 * file are the only places hex colour values may appear in app code. Everything else uses the tokens directly.
 */
export const BRAND_THEME_COLOR = "#475bff";
export const BRAND_BACKGROUND_COLOR = "#f5f6fa";

/** token name (app/globals.css, without --color-) → value; mirrored, never a second source */
export const BRAND_PALETTE = {
  "primary-700": "#3a4beb",
  "primary-800": "#2f3ecc",
  "primary-900": "#2a3587",
  "accent-400": "#8c98ff",
  "accent-700": "#0471ac",
  "ink-900": "#18191b",
  "ink-700": "#33353a",
  "ink-50": "#f5f6fa",
  "brand-violet": "#5000f0",
  // HOME-1 share image (lib/og/og-card.tsx renders outside CSS)
  "accent-300": "#b3bcff",
  "primary-100": "#e0e4ff",
  "surface": "#ffffff",
} as const;
