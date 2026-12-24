import type { Metadata } from "next";
import { SettingsColumns } from "@/components/settings/settings-frame";
import { NotificationsView } from "@/components/settings/category-views";
import { settingsCategoryPage } from "@/lib/settings/page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Notifications", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C v3: Settings › Notifications — every row "Coming soon" (reminders are not built yet). */
export default async function NotificationSettingsPage() {
  const { categories } = await settingsCategoryPage("/settings/notifications");
  return (
    <SettingsColumns active="notifications" categories={categories}>
      <NotificationsView />
    </SettingsColumns>
  );
}
