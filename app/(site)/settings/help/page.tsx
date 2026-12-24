import type { Metadata } from "next";
import { SettingsColumns } from "@/components/settings/settings-frame";
import { HelpView } from "@/components/settings/category-views";
import { settingsCategoryPage } from "@/lib/settings/page";
import { isSupportTicketsEnabled } from "@/lib/support/tickets";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Help", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C v3: Settings › Help — Help centre, Report a problem (a ticket when tickets are on, else Contact), legal links. */
export default async function HelpSettingsPage() {
  const { categories } = await settingsCategoryPage("/settings/help");
  return (
    <SettingsColumns active="help" categories={categories}>
      <HelpView reportHref={isSupportTicketsEnabled() ? "/help/tickets" : "/contact"} />
    </SettingsColumns>
  );
}
