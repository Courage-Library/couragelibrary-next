import { notFound } from "next/navigation";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { renderSettings } from "@/components/settings/settings-route";

export const dynamic = "force-dynamic";

/** ONBOARD-FIX-1: /settings/<category or old sub-page> opened from another page → the popup (see ../page.tsx). */
export default async function SettingsSectionPopup({ params }: { params: Promise<{ section: string }> }) {
  if (!isProfilesEnabled()) notFound();
  const { section } = await params;
  return await renderSettings([section], "modal");
}
