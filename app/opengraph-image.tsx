import { OG_CONTENT_TYPE, OG_SIZE } from "@/lib/og/og-card";
import { readPublicAsset } from "@/lib/og/public-asset";
import { DEFAULT_SHARE } from "@/content/share";

/**
 * OG-IMAGE-1 (owner design "B1 · Sharper product proof"; was HOME-1's ogCard): the DEFAULT share image — for "/" and
 * for every page without its own (config/site.ts ogImage). A static 1200 × 630 PNG rendered from content/share.ts by
 * scripts/og/render-default-share.cjs with the site's own Poppins / Inter (next/og cannot read their woff2 files).
 * Exam / category pages keep their own card (app/(site)/exams/[slug]/opengraph-image.tsx). No database read.
 */
export const dynamic = "force-dynamic";
export const alt = DEFAULT_SHARE.imageAlt;
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

/** public/og/default-share.png */
const DEFAULT_SHARE_PNG = "og/default-share.png";

export default async function Image() {
  const png = await readPublicAsset(DEFAULT_SHARE_PNG);
  return new Response(new Uint8Array(png), {
    status: 200,
    headers: { "Content-Type": OG_CONTENT_TYPE, "Content-Length": String(png.length), "Cache-Control": "public, max-age=3600, s-maxage=86400" },
  });
}
