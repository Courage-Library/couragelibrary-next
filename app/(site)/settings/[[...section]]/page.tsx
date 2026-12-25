import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { renderSettings } from "@/components/settings/settings-route";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings", robots: { index: false, follow: false } };

/**
 * ONBOARD-FIX-1 (owner-approved route plan, 25 Dec 2026): THE Settings page for every /settings/* URL — a direct load, a
 * refresh, a shared link, the phone. It replaces the 13 Phase C pages (Settings home, 6 categories, 5 sub-pages and the
 * old /settings/profile redirect); the signed-in URL list (lib/auth/signed-in-routes.ts) is unchanged. A click from another
 * page opens the same window as a popup instead (app/(site)/@modal/(.)settings). The delete screens keep their own pages
 * (static segments win). PROFILES_ENABLED off → 404; signed out → sign-in (lib/settings/page.ts, before any read).
 */
export default async function SettingsPage({ params }: { params: Promise<{ section?: string[] }> }) {
  if (!isProfilesEnabled()) notFound();
  const { section } = await params;
  return await renderSettings(section, "page");
}
