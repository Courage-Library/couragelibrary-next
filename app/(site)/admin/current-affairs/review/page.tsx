import React from "react";
import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { AdminCurrentAffairsService } from "@/services/admin-current-affairs.service";
import { CaReviewQueue } from "@/components/admin/current-affairs/ca-review-queue";

export const dynamic = "force-dynamic";

export const revalidate = 0;

export const metadata: Metadata = { title: "Review current affairs" };

/**
 * CA-8.2 (owner-approved mockup, tab "Admin review") — Current Affairs › REVIEW. The stories waiting for a decision
 * (DRAFT / IN_REVIEW), newest first, read by the guarded queue read (current_affairs.edit). Approve and Reject show only
 * with current_affairs.publish; every call they make goes to the EXISTING guarded routes, which check the key again.
 */
export default async function CurrentAffairsReviewPage() {
  const viewer = await requireAdminPage({ permission: "current_affairs.edit", path: "/admin/current-affairs/review" });
  const queue = await AdminCurrentAffairsService.listReviewQueue();
  const loadError = queue.success ? null : "The review list could not be loaded. Reload the page to try again.";
  return <CaReviewQueue items={queue.success && queue.data ? queue.data : []} loadError={loadError} canApprove={viewer.can("current_affairs.publish")} />;
}
