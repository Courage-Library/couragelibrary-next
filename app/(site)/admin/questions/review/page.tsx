import React from "react";
import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { AdminQuestionFactoryService } from "@/services/question-factory/admin-question-factory.service";
import { getFocusQueueCount } from "@/lib/admin/today";
import { ReviewQueue } from "@/components/admin/questions/review-queue";

export const dynamic = "force-dynamic";

export const revalidate = 0;

export const metadata: Metadata = { title: "Review questions" };

/**
 * ADMIN-UX-11 (owner design #147) — Questions › REVIEW. The newest 500 drafts waiting for a decision (draft, in review,
 * changes requested, approved — the service's own default list) and the real in-review total (head count).
 * Same guard as before (staff + admin); every decision goes through the EXISTING guarded QF server actions, and the auto
 * checks are computed on the server (qfGetFocusItemAction). No answers leave this page in the list.
 */
export default async function QuestionsReviewPage() {
  await requireAdminPage({ allowStaff: true, path: "/admin/questions/review" });
  const [queue, inReviewTotal] = await Promise.all([AdminQuestionFactoryService.listReviewQueue({ limit: 500 }), getFocusQueueCount()]);
  const items = queue.success && queue.data ? queue.data : [];
  const loadError = queue.success ? null : "The review list could not be loaded. Reload the page to try again.";

  return <ReviewQueue items={items} inReviewTotal={inReviewTotal} loadError={loadError} />;
}
