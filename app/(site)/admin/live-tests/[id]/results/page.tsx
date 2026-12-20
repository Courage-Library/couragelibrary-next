import { isFeatureEnabled } from "@/config/features";
import { FeatureDisabledPanel } from "@/components/admin/feature-disabled-panel";
import React from "react";
import { notFound } from "next/navigation";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { LiveTestResultService } from "@/services/live-test-result.service";
import { AdminLiveTestResultsManager } from "@/components/admin/live-tests/admin-live-test-results-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { quarantinedClient } from "@/lib/supabase/quarantine";

// TYPES-1:C-ADMIN-LIVE-TEST-RESULTS-PAGE — QUARANTINED (LIVE_TESTS flag off; known-broken against the live schema). The Supabase client is
// obtained through lib/supabase/quarantine.ts (registered in docs/reports/types/TYPES1_ESCAPES.json).
const QUARANTINE_TAG = "TYPES-1:C-ADMIN-LIVE-TEST-RESULTS-PAGE" as const;


interface Props {
  params: Promise<{ id: string }>;
}

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Admin Live Test Results Manager | Courage Library",
};

export default async function AdminLiveTestResultsPage({ params }: Props) {
  await requireAdminPage({ permission: "analytics.view", path: "/admin/live-tests" }); // SEC-1D: admin only
  if (!isFeatureEnabled("LIVE_TESTS")) return <FeatureDisabledPanel feature="LIVE_TESTS" />;
  const { id } = await params;
  const adminSb = quarantinedClient(createAdminServerSupabaseClient(), QUARANTINE_TAG);

  // 1. Fetch Event
  const { data: event } = await adminSb
    .from("live_test_events")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!event) {
    notFound();
  }

  // 2. Fetch Snapshots Summary
  const summary = await LiveTestResultService.getAdminResultsSummary(id);

  // 3. Fetch Top Leaderboard Entries
  const targetSnapshotId = summary.activeSnapshot?.id || summary.snapshots[0]?.id;
  let leaderboardEntries: any[] = [];
  if (targetSnapshotId) {
    const { data: entries } = await adminSb
      .from("live_test_leaderboard_entries")
      .select("*")
      .eq("snapshot_id", targetSnapshotId)
      .order("rank", { ascending: true })
      .order("time_spent_seconds", { ascending: true })
      .limit(100);

    leaderboardEntries = entries || [];
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <AdminLiveTestResultsManager
        event={event}
        snapshots={summary.snapshots}
        activeSnapshot={summary.activeSnapshot}
        leaderboardEntries={leaderboardEntries}
      />
    </div>
  );
}
