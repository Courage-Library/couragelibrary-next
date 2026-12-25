import { notFound } from "next/navigation";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { renderSettings } from "@/components/settings/settings-route";

export const dynamic = "force-dynamic";

/**
 * ONBOARD-FIX-1 (owner-approved route plan): /settings opened from another page → the Settings window as a popup over that
 * page (intercepting route; a direct load / refresh gets the full page app/(site)/settings/[[...section]]). Only /settings
 * and /settings/<one section> are intercepted (this file and [section]/page.tsx): the delete screens
 * (/settings/account/delete[/confirm]) can never open as a popup. Same guard as the page: flag → 404, signed out → sign-in.
 */
export default async function SettingsPopup() {
  if (!isProfilesEnabled()) notFound();
  return await renderSettings([], "modal");
}
