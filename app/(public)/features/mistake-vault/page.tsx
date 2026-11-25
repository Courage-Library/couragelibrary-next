import type { Metadata } from "next";
import { FeaturePage } from "@/components/public/feature-page";
import { FEATURE_PAGES } from "@/content/feature-pages";
import { NAV_EN } from "@/content/nav/labels";
import { getSignupAvailability } from "@/lib/auth/signup-availability";
import { startAction } from "@/lib/nav/visitor-nav";
import { constructMetadata } from "@/lib/seo/metadata";

/** LANDING-2 §5: the public Mistake Vault page (cached; indexable; in the sitemap). Signed-in students open /mistakes. */
export const revalidate = 300;
const T = FEATURE_PAGES["mistake-vault"];
export const metadata: Metadata = constructMetadata({ title: T.metaTitle, description: T.metaDescription, canonicalUrl: "/features/mistake-vault" });

export default async function MistakeVaultFeaturePage() {
  const open = await getSignupAvailability().then((a) => a !== "closed", () => false);
  return <FeaturePage t={T} start={startAction(NAV_EN, open)} />;
}
