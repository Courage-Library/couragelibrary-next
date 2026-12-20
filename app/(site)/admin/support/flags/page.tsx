import React from "react";
import { AdminCommunityManager } from "@/components/admin/admin-community-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadFlagInbox, loadWaitingCounts } from "@/lib/admin/support-inbox.server";

export const dynamic = "force-dynamic";

export const revalidate = 0;

/** ADMIN-UX-13 (item 150): community flags in the shared Reports & support inbox — each post in context (staff + admin, unchanged guard) */
export default async function AdminCommunityPage() {
  const ctx = await requireAdminPage({ permission: "moderation.act", path: "/admin/support/flags" });
  const [flags, waiting] = await Promise.all([loadFlagInbox(), loadWaitingCounts(ctx.can("question_reports.manage"))]);

  return <AdminCommunityManager flags={flags ?? []} loadError={flags === null} waiting={waiting} />;
}
