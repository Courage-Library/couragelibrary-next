/**
 * OG-IMAGE-CACHE-BUST (decision 132): the share-image version. Facebook, WhatsApp, LinkedIn and X cache a share
 * image by its URL, so every og:image / twitter:image of our own routes carries `?v=<OG_VERSION>`.
 * BUMP THIS when a share image changes (public/og/default-share.png, lib/og/og-card.tsx, an exam card…).
 */
export const OG_VERSION = "b1";

/** A share image on our own site gets `?v=` (an existing query keeps its keys); an image on another host is unchanged. */
export function versionedOgImage(url: string, siteUrl: string): string {
  if (/^https?:\/\//.test(url) && !url.startsWith(`${siteUrl}/`)) return url;
  const u = new URL(url, `${siteUrl}/`);
  u.searchParams.set("v", OG_VERSION);
  return u.toString();
}
