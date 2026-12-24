import type { Metadata } from "next";
import { SettingsColumns } from "@/components/settings/settings-frame";
import { BillingView } from "@/components/settings/category-views";
import { settingsCategoryPage } from "@/lib/settings/page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Plan & billing", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C v3: Settings › Plan & billing — the Free plan (early access); orders and invoices once payments open. */
export default async function BillingSettingsPage() {
  const { categories } = await settingsCategoryPage("/settings/billing");
  return (
    <SettingsColumns active="billing" categories={categories}>
      <BillingView />
    </SettingsColumns>
  );
}
