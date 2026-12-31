import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { constructMetadata } from "@/lib/seo/metadata";
import { BRAND_THEME_COLOR } from "@/config/brand";
import { LITE_MODE_SCRIPT } from "@/lib/ui/lite-mode";
import { AUTH_HINT_SCRIPT } from "@/lib/ui/auth-hint";
import { NAV_PREFS_SCRIPT } from "@/lib/ui/nav-prefs";
import "./globals.css";
import "./nav.css";
// UI-0 FOUNDATION: the student shell stylesheet (app/nav-student.css) is imported by components/nav/student-shell.tsx
// (route-level, with the (site) layout) — the root stylesheet only holds what every page needs
import "./footer.css";

// BRAND-2 (bilingual typography) + BUILD-FONT-1: the three families are committed woff2 files in app/fonts (SIL OFL 1.1,
// see app/fonts/NOTICE.md) loaded by next/font/local — the build never fetches from Google. Each subset is its own
// instance sharing ONE family name, so the browser downloads a file only when the page has a character in its
// unicode-range (an English page downloads no Devanagari file; font budget ≤ 160 KB, gated). Only Poppins 700 Latin
// (the hero H1) is preloaded; every other face swaps in over a size-adjusted Arial fallback (no visible jump).
// next/font options must be literals (no shared constants): the unicode ranges are Google Fonts' own subset ranges.
const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
  preload: false,
  adjustFontFallback: "Arial",
  declarations: [
    { prop: "font-family", value: "'CL Inter'" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const interExt = localFont({
  src: "./fonts/inter-latin-ext.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter-ext",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "'CL Inter'" },
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});
const poppins = localFont({
  src: "./fonts/poppins-700-latin.woff2",
  weight: "700",
  display: "swap",
  variable: "--font-poppins",
  preload: true,
  adjustFontFallback: "Arial",
  declarations: [
    { prop: "font-family", value: "'CL Poppins'" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const poppins600 = localFont({
  src: "./fonts/poppins-600-latin.woff2",
  weight: "600",
  display: "swap",
  variable: "--font-poppins-600",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "'CL Poppins'" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
// LANDING-2 (owner, 2026-11-26): Poppins Light for the light half of the two-tone headings and the footer signature —
// Latin subset only (7.7 KB), display swap, never preloaded (only pages that use it download it)
const poppins300 = localFont({
  src: "./fonts/poppins-300-latin.woff2",
  weight: "300",
  display: "swap",
  variable: "--font-poppins-300",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "'CL Poppins'" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const poppinsExt = localFont({
  src: [
    { path: "./fonts/poppins-600-latin-ext.woff2", weight: "600" },
    { path: "./fonts/poppins-700-latin-ext.woff2", weight: "700" },
  ],
  display: "swap",
  variable: "--font-poppins-ext",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "'CL Poppins'" },
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});
const poppinsHi = localFont({
  src: [
    { path: "./fonts/poppins-600-devanagari.woff2", weight: "600" },
    { path: "./fonts/poppins-700-devanagari.woff2", weight: "700" },
  ],
  display: "swap",
  variable: "--font-poppins-hi",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "'CL Poppins'" },
    {
      prop: "unicode-range",
      value: "U+0900-097F, U+1CD0-1CF4, U+1CF7-1CF9, U+200C-200D, U+20A8, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF, U+11B00-11B0A",
    },
  ],
});
const devanagari = localFont({
  src: "./fonts/noto-sans-devanagari-devanagari.woff2",
  weight: "400 600",
  display: "swap",
  variable: "--font-devanagari",
  preload: false,
  adjustFontFallback: "Arial",
  declarations: [
    { prop: "font-family", value: "'CL Noto Sans Devanagari'" },
    {
      prop: "unicode-range",
      value: "U+0900-097F, U+1CD0-1CF4, U+1CF7-1CF9, U+200C-200D, U+20A8, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF, U+11B00-11B0A",
    },
  ],
});
// LIVE-GREEN-1 3c (owner): the SAME Noto Sans Devanagari file at font-display OPTIONAL, for the Hindi landing "/hi"
// only (it maps --font-devanagari to this variable on its own wrapper): no swap there, so its H1 never re-wraps
// (LANDING1-PAGES L-8 was 0.087; a route preload did not help on slow links). Declared here because fonts load in the
// root layout only (DESIGN-RATCHET R-4); unused faces download nothing, so "/" stays Devanagari-free (BRAND2 P-01).
const devanagariOptional = localFont({
  src: "./fonts/noto-sans-devanagari-devanagari.woff2",
  weight: "400 600",
  display: "optional",
  variable: "--font-devanagari-optional",
  preload: false,
  adjustFontFallback: "Arial",
  declarations: [
    { prop: "font-family", value: "'CL Noto Sans Devanagari Optional'" },
    {
      prop: "unicode-range",
      value: "U+0900-097F, U+1CD0-1CF4, U+1CF7-1CF9, U+200C-200D, U+20A8, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF, U+11B00-11B0A",
    },
  ],
});
// LANDING-2 L-8 (owner, 2026-12-02): the hero H1 re-wrapped when its Latin faces swapped in over the Linux fallback
// (CI L8-DIAG, run 46870163416: "/" @ 390 CLS 0.237, "/hi" @ 390 0.158). The hero H1 ALONE uses these optional-display
// twins of the SAME files (no extra bytes, never preloaded): ready at first paint → used; otherwise the H1 keeps its
// fallback for that view and never swaps. Every other text keeps the swap faces above. Gates: R-4, C-07, LD-11, L-8b.
const h1InterOptional = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  display: "optional",
  variable: "--font-h1-inter",
  preload: false,
  // the SAME setting as the swap Inter face: next/font then emits the SAME file (a different setting = a second 47 KB copy)
  adjustFontFallback: "Arial",
  declarations: [
    { prop: "font-family", value: "'CL H1 Inter'" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const h1Poppins600Optional = localFont({
  src: "./fonts/poppins-600-latin.woff2",
  weight: "600",
  display: "optional",
  variable: "--font-h1-poppins-600",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "'CL H1 Poppins'" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const h1Poppins300Optional = localFont({
  src: "./fonts/poppins-300-latin.woff2",
  weight: "300",
  display: "optional",
  variable: "--font-h1-poppins-300",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "'CL H1 Poppins'" },
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const FONT_VARIABLES = [inter, interExt, poppins, poppins600, poppins300, poppinsExt, poppinsHi, devanagari, devanagariOptional, h1InterOptional, h1Poppins600Optional, h1Poppins300Optional]
  .map((f) => f.variable)
  .join(" ");

export const metadata: Metadata = constructMetadata();

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  // brand primary-600; config/brand.ts mirrors the token (design ratchet R-7).
  themeColor: BRAND_THEME_COLOR,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: the lite-mode script may add `lite` to <html> before React hydrates (by design)
    <html lang="en" className={`h-full ${FONT_VARIABLES}`} suppressHydrationWarning>
      <head>
        {/* BRAND-2: low-end devices get solid surfaces (no blur) before first paint — see lib/ui/lite-mode.ts */}
        <script dangerouslySetInnerHTML={{ __html: LITE_MODE_SCRIPT }} />
        {/* PERF-HOME-1: which link set the cached public pages show (before the first paint) — lib/ui/auth-hint.ts */}
        <script dangerouslySetInnerHTML={{ __html: AUTH_HINT_SCRIPT }} />
        {/* NAV-1 Stage B: the student sidebar's remembered collapse, before the first paint (no shift) — lib/ui/nav-prefs.ts */}
        <script dangerouslySetInnerHTML={{ __html: NAV_PREFS_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col bg-canvas text-fg antialiased selection:bg-primary-100 selection:text-primary-900">
        {/* PERF-HOME-1: the shell lives in the route groups — app/(site)/layout.tsx (session) and app/(public)/layout.tsx (cookie-free, cached) */}
        {children}
      </body>
    </html>
  );
}
