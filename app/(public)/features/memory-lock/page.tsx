import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FeaturePage } from "@/components/public/feature-page";
import { FEATURE_PAGES } from "@/content/feature-pages";
import { NAV_EN } from "@/content/nav/labels";
import { getSignupAvailability } from "@/lib/auth/signup-availability";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { startAction } from "@/lib/nav/visitor-nav";
import { constructMetadata } from "@/lib/seo/metadata";

/**
 * LANDING-2 §5: the public Memory Lock page — ONLY while MEMORY_LOCK_ENABLED is on (off → 404, never linked, not in the
 * sitemap). Cached; signed-in students open /memory-lock.
 */
export const revalidate = 300;
const T = FEATURE_PAGES["memory-lock"];
export function generateMetadata(): Metadata {
  return isMemoryLockEnabled() ? constructMetadata({ title: T.metaTitle, description: T.metaDescription, canonicalUrl: "/features/memory-lock" }) : { robots: { index: false, follow: false } };
}

export default async function MemoryLockFeaturePage() {
  if (!isMemoryLockEnabled()) notFound();
  const open = await getSignupAvailability().then((a) => a !== "closed", () => false);
  return <FeaturePage t={T} start={startAction(NAV_EN, open)} />;
}
