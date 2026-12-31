import type { NextConfig } from "next";
import { CANONICAL_HOST_PATTERN } from "./config/site";
import { ADMIN_REDIRECTS, SETTINGS_TAB_REDIRECTS } from "./lib/admin/nav-redirects";
import { LEGACY_REDIRECTS } from "./lib/seo/legacy-redirects";
import { PRIVATE_NOINDEX_SOURCES, PRIVATE_NOINDEX_VALUE } from "./lib/seo/private-routes";
import { BRAND_SUITE } from "./lib/seo/brand-icons";

const SHARP_LINUX_FILES = [
  "./node_modules/@img/sharp-linux-x64/**/*",
  "./node_modules/@img/sharp-libvips-linux-x64/**/*",
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // EXAM-UX-1: the exam-layout test fixture (app/(fixture)/…/*.fixture.tsx) is a route ONLY in a build made with
  // EXAM_UX_FIXTURE=1 (local page checks). The production deploy never sets it, so the fixture does not exist in any deployed build.
  pageExtensions: ["tsx", "ts", "jsx", "js", ...(process.env.EXAM_UX_FIXTURE === "1" ? ["fixture.tsx"] : [])],
  // WORKER-SIZE-TRIM B1 (owner, 2026-12-19): webpack bundled katex into two server layers (RSC + server actions), 542 KiB
  // of the Cloudflare worker for one library. Left out of the webpack chunks here, OpenNext bundles node_modules/katex ONCE.
  // Same pinned version and options (lib/lessons/katex-render.ts); its CSS import still goes through Next.
  // Gate KATEX-ONE-COPY (scripts/test_katex_one_copy.cjs): exactly katex here; both katex builds render identically.
  serverExternalPackages: ["katex"],
  // LOGO-P0 (2026-10-31): belt and braces — the tracer's sharp special case already emits sharp's installed @img packages;
  // the Linux binary + libvips are also listed explicitly for every route that runs the logo pipeline
  // (scripts/ci/sharp-trace-check.cjs proves the traced set alone encodes, with a negative control)
  outputFileTracingIncludes: {
    "/admin/exams": SHARP_LINUX_FILES,
    "/api/health/image": SHARP_LINUX_FILES,
  },
  // LOGO-P0b (2026-10-31): ROOT CAUSE of the /admin/exams crash — a logo upload over Next's default 1 MB Server Action
  // body limit was rejected (413) before our validation ran. 2 MB = the 1 MB file rule + multipart headroom. This applies
  // to EVERY Server Action: each file-accepting action caps its own file at 1 MB (logo, bulk-import image, reward
  // image) and every student-reachable action caps its own text (audit: docs/ops/LOGO_P0.md)
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "ubawtavmfwvmxfrwwwws.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
  // LOGO-MEDIA-1: logos are served from our own origin (lib/logos/exam-logo.ts LOGO_MEDIA_PREFIX) — the storage host /
  // project ref never appears in public HTML. Content-hash paths: immutable.
  rewrites: async () => {
    const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
    // SEO-1 + RELEASE-1: /favicon.ico and /apple-touch-icon.png are plain files in public/ (byte-identical copies of the
    // logo suite's favicon.ico / apple-touch-icon-180.png). NOT rewrites: on Cloudflare Workers (OpenNext) a rewrite to a
    // public/ file is not served from the assets — both answered 404 after the cutover.
    return base ? [{ source: "/media/logos/:path*", destination: `${base}/storage/v1/object/public/org-logos/:path*` }] : [];
  },
  // UX-2b: the former Premium hub is retired; plans live on /pricing ("Free during early access. Pro coming soon.")
  redirects: async () => [
    { source: "/premium", destination: "/pricing", permanent: true },
    // PAY-1 B1 (PAY-LEGACY-RETIRE-1): the legacy checkout pages are retired; Pro is bought on /pricing (308)
    { source: "/checkout", destination: "/pricing", permanent: true },
    { source: "/checkout/:path*", destination: "/pricing", permanent: true },
    // LEGAL-PAGES-1: the grievance details live in Contact Us & Grievance, section 5.1 (308)
    { source: "/grievance", destination: "/contact#grievance-officer", permanent: true },
    // SEO-1: /category/<slug> duplicated /exams/<slug> (200 with a canonical to it) — one 308 instead
    { source: "/category/:slug", destination: "/exams/:slug", permanent: true },
    // ADMIN-IA-1: every moved admin address → its new place (308; the query string is kept)
    // RBAC-RB follow-up: /admin/settings?tab=<name> → that page (before the plain /admin/settings redirect below)
    ...SETTINGS_TAB_REDIRECTS.map((r) => ({ source: "/admin/settings", has: [{ type: "query" as const, key: "tab", value: r.tab }], destination: r.to, permanent: true })),
    ...ADMIN_REDIRECTS.map((r) => ({ source: r.from, destination: r.to, permanent: true })),
    // DOMAIN-CUTOVER-1 (Q4): every legacy couragelibrary.in URL → one 308 to the closest new page (lib/seo/legacy-redirects.ts)
    ...LEGACY_REDIRECTS.map((r) => ({ source: r.source, destination: r.destination, permanent: true })),
  ],
  headers: async () => [
    // LOGO-MEDIA-1: a logo path names exactly one image (content hash), so it never changes
    { source: "/media/logos/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    // HOME-1 product screenshots: fixed names (re-captured in place), so a day of cache + a week of background refresh
    { source: "/marketing/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] },
    // SEO-HYGIENE-1: every host that is not the production site (*.workers.dev, previews, localhost) is never indexed
    {
      source: "/(.*)",
      missing: [{ type: "host", value: CANONICAL_HOST_PATTERN }],
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
    },
    // SEO-1: private and thin routes are never indexed, on every host (lib/seo/private-routes.ts)
    ...PRIVATE_NOINDEX_SOURCES.map((source) => ({ source, headers: [{ key: "X-Robots-Tag", value: PRIVATE_NOINDEX_VALUE }] })),
    {
      source: "/(.*)",
      headers: [
        {
          key: "X-Content-Type-Options",
          value: "nosniff",
        },
        {
          key: "X-Frame-Options",
          value: "DENY",
        },
        {
          key: "Referrer-Policy",
          value: "strict-origin-when-cross-origin",
        },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=()",
        },
        // RESIL-ACCESS (owner D2, 31 Dec 2026): HSTS, production builds only, one year, this host only — NO
        // includeSubDomains, NO preload (both are hard to undo). Browsers ignore it on http (local / fixture servers).
        // Reaches every page the Worker renders; Workers static assets do not get next.config headers.
        ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
      ],
    },
  ],
};

export default nextConfig;
