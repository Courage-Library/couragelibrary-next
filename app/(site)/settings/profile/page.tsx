import { notFound, redirect } from "next/navigation";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";

export const dynamic = "force-dynamic";

/**
 * F8 (#80) → ONBOARD-1 Phase C v3 (owner 24 Dec 2026): Settings and Profile are separate pages. The old "Profile" settings
 * page moved: username → Profile › Edit profile; public profile, leaderboards and delete → Settings › Privacy. Old links
 * (e-mails, bookmarks) land on Settings › Privacy. Flag off → 404 and signed out → sign-in, as before (the page's own guard).
 */
export default async function OldProfileSettingsPage() {
  if (!isProfilesEnabled()) notFound();
  const session = await getSessionState(await createServerSupabaseClient());
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent("/settings/privacy")}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent("/settings/privacy")}`);
  redirect("/settings/privacy");
}
