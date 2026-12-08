import { siteConfig } from "@/config/site";

/**
 * FOOTER-1 (owner spec docs/design/FOOTER_V1_SPEC.md §1, decisions 23 Nov 2026) — the ONE typed config the footer
 * reads for owner-provided values. A value that is not set (null / "") hides its element: no placeholder text, no
 * invented address or handle, and never the account / owner e-mail. Gated: scripts/test_footer1.cjs.
 *   contactEmail  public contact address — FOOTER-1b (owner, 23 Nov 2026): the owner-approved public address, set here
 *                 explicitly (never read from the account / shell copy); null = no mailto in the footer
 *   libraryPath   the existing page about the physical study library in Kanpur — /about#started (the "Where we
 *                 started" section heading carries id="started"; verified in the gate)
 *   social        from siteConfig.links (the same source as the JSON-LD sameAs), so the icons and the structured data
 *                 can never disagree; only https URLs count
 *   listings      FOOTER-LISTINGS-1 (owner, 9 Dec 2026): the "Find us on" spot — directories / profiles where Courage
 *                 Library is listed (NOT the social networks above: those are the icons). One entry per line, in the
 *                 shown order; adding one (e.g. Product Hunt) is a one-line change. Absolute https URLs only.
 */
export type SocialKey = "youtube" | "instagram" | "telegram" | "twitter" | "linkedin" | "facebook" | "whatsapp";

export interface FooterListing {
  key: string;
  label: string;
  href: string;
}

export interface FooterConfig {
  contactEmail: string | null;
  libraryPath: string | null;
  social: Partial<Record<SocialKey, string>>;
  listings: readonly FooterListing[];
}

/** FOOTER-1b (owner): YouTube · Instagram · Facebook · X · LinkedIn (then the not-configured ones) */
export const SOCIAL_ORDER: readonly SocialKey[] = ["youtube", "instagram", "facebook", "twitter", "linkedin", "telegram", "whatsapp"];

export const SOCIAL_LABEL: Record<SocialKey, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  telegram: "Telegram",
  twitter: "X (Twitter)",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  whatsapp: "WhatsApp",
};

export const FOOTER_CONFIG: FooterConfig = {
  contactEmail: "support@couragelibrary.in",
  libraryPath: "/about#started",
  social: {
    youtube: siteConfig.links.youtube,
    instagram: siteConfig.links.instagram,
    telegram: siteConfig.links.telegram,
    twitter: siteConfig.links.twitter,
    linkedin: siteConfig.links.linkedin,
    facebook: siteConfig.links.facebook,
    whatsapp: siteConfig.links.whatsapp,
  },
  listings: [
    { key: "auraplusplus", label: "Aura++", href: "https://auraplusplus.com/projects/courage-library" },
    { key: "buymeacoffee", label: "Buy Me a Coffee", href: "https://buymeacoffee.com/couragelibrary" },
    { key: "github", label: "GitHub", href: "https://github.com/Courage-Library" },
  ],
};

const EMAIL_RX = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i;
const PLACEHOLDER_RX = /example\.|\[|\]|placeholder|your-|xxx/i;
const HTTPS_RX = /^https:\/\/[^\s]+$/;

/** a configured, real-looking public address — else null (hidden) */
export function footerEmail(c: FooterConfig = FOOTER_CONFIG): string | null {
  const v = (c.contactEmail ?? "").trim();
  return v && EMAIL_RX.test(v) && !PLACEHOLDER_RX.test(v) ? v : null;
}

/** the configured accounts, in a fixed order — https only, never a placeholder */
export function footerSocials(c: FooterConfig = FOOTER_CONFIG): Array<{ key: SocialKey; href: string; label: string }> {
  return SOCIAL_ORDER.flatMap((key) => {
    const v = (c.social[key] ?? "").trim();
    return /^https:\/\/[^\s]+$/.test(v) && !PLACEHOLDER_RX.test(v) ? [{ key, href: v, label: SOCIAL_LABEL[key] }] : [];
  });
}

/** FOOTER-LISTINGS-1: the configured listings, in order — absolute https URLs and a label only, never a placeholder */
export function footerListings(c: FooterConfig = FOOTER_CONFIG): readonly FooterListing[] {
  return (c.listings ?? []).flatMap((l) => {
    const href = (l.href ?? "").trim();
    const label = (l.label ?? "").trim();
    return label && HTTPS_RX.test(href) && !PLACEHOLDER_RX.test(href) ? [{ key: l.key, label, href }] : [];
  });
}

/** the library page — an internal path only */
export function footerLibraryPath(c: FooterConfig = FOOTER_CONFIG): string | null {
  const v = (c.libraryPath ?? "").trim();
  return v.startsWith("/") && !v.startsWith("//") ? v : null;
}
