import type { Metadata } from "next";
import { SettingsColumns, CategoryTitle, SettingsSection } from "@/components/settings/settings-frame";
import { VisibilitySection } from "@/components/settings/category-views";
import { settingsCategoryPage } from "@/lib/settings/page";
import { isAccountDeletionEnabled } from "@/lib/privacy/account-deletion";
import { PrivacySettingsSection } from "@/components/privacy/privacy-settings-section";
import { SETTINGS_COPY } from "@/content/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy", robots: { index: false, follow: false } };

const DELETE_ACCOUNT_MAILTO = "mailto:support@couragelibrary.in?subject=Account%20deletion%20request";

/**
 * ONBOARD-1 Phase C v3: Settings › Privacy — Public profile + mock leaderboards as switches (today's rules: 18+, boards of 30+)
 * and Your data. PRIVACY-1 Phase A (mockup 127): flag ACCOUNT_DELETION_ENABLED on → THE shared block (in-app flow, a red text
 * link, never a button); off (default) → LEGAL-PAGES-1's interim e-mail request.
 */
export default async function PrivacySettingsPage() {
  const { profile, categories } = await settingsCategoryPage("/settings/privacy");
  return (
    <SettingsColumns active="privacy" categories={categories}>
      <CategoryTitle>{SETTINGS_COPY.categories.privacy}</CategoryTitle>
      <VisibilitySection username={profile.username} profilePublic={profile.profilePublic} adultConfirmed={profile.adultConfirmed} leaderboardOptIn={profile.leaderboardOptIn} />
      {isAccountDeletionEnabled() ? (
        <PrivacySettingsSection />
      ) : (
        // LEGAL-PAGES-1 (interim, no DB): "Delete my account" opens an e-mail request
        <SettingsSection id="delete-account" title={SETTINGS_COPY.privacy.yourData}>
          <div className="flex flex-col gap-1 rounded-card border border-cl-line bg-cl-white px-4 py-3 sm:px-5" data-delete-account="">
            <a href={DELETE_ACCOUNT_MAILTO} className="focus-ring inline-flex min-h-12 w-fit items-center rounded-badge text-body-sm font-semibold text-danger-700 underline underline-offset-2">
              Delete my account
            </a>
            <p className="text-caption text-cl-slate">{SETTINGS_COPY.privacy.deleteFallback}</p>
          </div>
        </SettingsSection>
      )}
    </SettingsColumns>
  );
}
