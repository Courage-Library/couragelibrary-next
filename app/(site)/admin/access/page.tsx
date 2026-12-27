import { requireAdminPage } from "@/lib/auth/require-admin";
import { Container } from "@/components/ui/layout";
import { FEATURE_CODES, loadAccessPolicyForAdmin } from "@/lib/access/policy";
import { AccessPolicyPanel } from "./access-policy-panel";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";
import { FreeLimitsPanel } from "./free-limits-panel";
import { MockRulesService } from "@/services/mock-rules.service";

export const dynamic = "force-dynamic";

/**
 * PAY-1 B2a: "Free & Pro" — which items are Free and which need Pro (docs/payments/PAY_1_DESIGN.md §7). ADMIN only;
 * every change is audited (who, when, old → new) and takes effect on the next request (no deploy, no cache).
 */
export default async function AdminAccessPage() {
  const admin = await requireAdminPage({ permission: "pricing.manage", path: "/admin/access" });
  // MOCK-RULES 2a: the Free limits switch — owner only (the panel is disabled for everyone else)
  const [{ rows, paywallEnabled, error }, freeLimits] = await Promise.all([loadAccessPolicyForAdmin(), MockRulesService.freeLimitsState()]);
  return (
    <Container className="flex max-w-4xl flex-col gap-6 py-8">
      <StudioPageHeader
        title="Free & Pro"
        description="Choose what is Free and what needs Pro. An item without its own setting follows its default; anything unknown is Pro. Changes apply straight away and are recorded."
      />
      <FreeLimitsPanel enabled={freeLimits} isOwner={admin.isOwner} />
      <AccessPolicyPanel rows={rows} paywallEnabled={paywallEnabled} loadError={error} features={FEATURE_CODES.map((f) => ({ code: f.code, label: f.label }))} />
    </Container>
  );
}
