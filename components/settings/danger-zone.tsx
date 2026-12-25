import { isAccountDeletionEnabled } from "@/lib/privacy/account-deletion";
import { PrivacySettingsSection } from "@/components/privacy/privacy-settings-section";
import { SETTINGS_COPY } from "@/content/settings";
import { SettingsSection } from "./settings-ui";
import { DeleteRequestFlow } from "./delete-flow";

const DELETE_ACCOUNT_MAILTO = "mailto:support@couragelibrary.in?subject=Account%20deletion%20request";

/**
 * ONBOARD-FIX-1 (mockup v4: "Danger zone" in Settings › Account) — a SERVER component handed to the Settings window, so
 * the PRIVACY-1 switch is read on the server exactly as before (moved here from the v3 Privacy page, rules unchanged):
 *   ACCOUNT_DELETION_ENABLED on  → THE shared PRIVACY-1 block (in-app flow: a red text link, never a button)
 *   off (default, production)    → LEGAL-PAGES-1's interim e-mail request, now behind the v4 survey + "Are you sure?" + tick
 * The switch stays OFF in this lane. The survey joins the in-app flow in Part B (migration 187, owner approval).
 */
export function DangerZone() {
  return isAccountDeletionEnabled() ? (
    <PrivacySettingsSection />
  ) : (
    <SettingsSection id="acc-danger" title={SETTINGS_COPY.account.danger} sub={SETTINGS_COPY.account.dangerSub} danger>
      <div data-delete-account="" data-delete-href={DELETE_ACCOUNT_MAILTO}>
        <DeleteRequestFlow requestHref={DELETE_ACCOUNT_MAILTO}>Delete my account</DeleteRequestFlow>
      </div>
    </SettingsSection>
  );
}
