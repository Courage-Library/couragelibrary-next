import type { Metadata } from "next";
import { SettingsColumns } from "@/components/settings/settings-frame";
import { AccountView } from "@/components/settings/category-views";
import { settingsCategoryPage } from "@/lib/settings/page";
import { maskEmail, signInMethods } from "@/lib/settings/nav";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C v3: Settings › Account — e-mail (masked), sign-in method, password (reset e-mail), sign out of all devices. */
export default async function AccountPage() {
  const { user, profile, categories } = await settingsCategoryPage("/settings/account");
  return (
    <SettingsColumns active="account" categories={categories}>
      <AccountView email={maskEmail(user.email)} methods={signInMethods(user.identities)} username={profile.username} />
    </SettingsColumns>
  );
}
