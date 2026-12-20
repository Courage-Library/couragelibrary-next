import React from "react";
import { redirect } from "next/navigation";
import { AdminPremiumService } from "@/services/admin-premium.service";
import { AdminPremiumManager } from "@/components/admin/premium/admin-premium-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";

export const metadata = {
  title: "Premium Control Center | Admin Studio | Courage Library",
  description: "Server-authoritative Premium governance, generator policies, exam availability, user entitlements, and audit trail.",
};

export const dynamic = "force-dynamic";

export default async function AdminPremiumPage({ searchParams }: { searchParams: Promise<{ auditViews?: string | string[] }> }) {
  await requireAdminPage({ permission: "payments.view", path: "/admin/payments/premium" }); // SEC-1C: admin only
  // REVIEW-STUDENT-FIXPACK: the audit explorer hides the question "viewed" marks unless ?auditViews=1
  const showReviewViews = (await searchParams).auditViews === "1";

  // Load consolidated overview, test series, and curated mocks in parallel
  const [overview, testSeries, curatedMocks] = await Promise.all([
    AdminPremiumService.getPremiumAdminOverview({ includeReviewViews: showReviewViews }),
    AdminPremiumService.listPremiumTestSeries(),
    AdminPremiumService.listCuratedPremiumMocks(),
  ]);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <AdminPremiumManager
        initialGlobalConfig={overview.globalConfig}
        initialGeneratorPolicy={overview.generatorPolicy}
        initialExamConfigs={overview.examConfigs}
        initialTestTypeConfigs={overview.testTypeConfigs}
        initialAnalytics={overview.analytics}
        initialAuditLogs={overview.recentAuditLogs}
        initialTestSeries={testSeries}
        initialCuratedMocks={curatedMocks}
        showReviewViews={showReviewViews}
      />
    </div>
  );
}
