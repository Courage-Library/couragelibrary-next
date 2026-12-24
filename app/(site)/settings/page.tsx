import type { Metadata } from "next";
import { CategoryList, SettingsColumns } from "@/components/settings/settings-frame";
import { AccountView } from "@/components/settings/category-views";
import { settingsCategoryPage } from "@/lib/settings/page";
import { maskEmail, signInMethods } from "@/lib/settings/nav";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C v3: Settings. Phone = the category list; desktop = the categories beside Account. PROFILES_ENABLED off → 404. */
export default async function SettingsPage() {
  const { user, profile, categories } = await settingsCategoryPage("/settings");
  return (
    <>
      <div className="mx-auto max-w-xl px-4 py-6 lg:hidden">
        <CategoryList categories={categories} />
      </div>
      <div className="hidden lg:block">
        <SettingsColumns active="account" categories={categories} back={null}>
          <AccountView email={maskEmail(user.email)} methods={signInMethods(user.identities)} username={profile.username} />
        </SettingsColumns>
      </div>
    </>
  );
}
