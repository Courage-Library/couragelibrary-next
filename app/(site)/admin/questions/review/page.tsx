import React from "react";
import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { AdminQuestionFactoryService } from "@/services/question-factory/admin-question-factory.service";
import { getFocusQueueCount } from "@/lib/admin/today";
import { ReviewQueue } from "@/components/admin/questions/review-queue";
import { parseBatchParam } from "@/lib/admin/bulk-check";
import type { QuestionReviewQueueItem } from "@/types/question-factory";
import type { FactoryTaxonomy } from "@/components/admin/questions/taxonomy";

export const dynamic = "force-dynamic";

export const revalidate = 0;

export const metadata: Metadata = { title: "Review questions" };

/**
 * ADMIN-UX-11 (owner design 147) — Questions › REVIEW. The newest 500 drafts waiting for a decision (draft, in review,
 * changes requested, approved — the service's own default list) and the real in-review total (head count).
 * Same guard as before (staff + admin); every decision goes through the EXISTING guarded QF server actions, and the auto
 * checks are computed on the server (qfGetFocusItemAction). No answers leave this page in the list.
 * BULK-IMPORTER-2 (decision 157): "Review this batch" opens ?batch=… — the SAME read filtered by its existing batchId
 * filter, once per batch of that import (read-only).
 * REVIEW-STUDENT-FIXPACK F16: isAdmin only shows the admin-only fast review controls; the server checks the role itself.
 * ADMIN-POLISH: + the existing taxonomy tree read (getTaxonomyTree, as on Add questions) to group the Topic picker by subject.
 */
export default async function QuestionsReviewPage({ searchParams }: { searchParams: Promise<{ batch?: string | string[] }> }) {
  const viewer = await requireAdminPage({ permission: "questions.review", path: "/admin/questions/review" });
  const batchIds = parseBatchParam((await searchParams).batch);
  const [queue, inReviewTotal, tree] = await Promise.all([
    batchIds.length > 0 ? readBatches(batchIds) : AdminQuestionFactoryService.listReviewQueue({ limit: 500 }),
    getFocusQueueCount(),
    AdminQuestionFactoryService.getTaxonomyTree(),
  ]);
  const items = withSubjects(queue.success && queue.data ? queue.data : [], tree.success && tree.data ? (tree.data as FactoryTaxonomy) : null);
  const loadError = queue.success ? null : "The review list could not be loaded. Reload the page to try again.";

  return <ReviewQueue items={items} inReviewTotal={inReviewTotal} loadError={loadError} batch={batchIds.length > 0 ? { count: items.length } : null} isAdmin={viewer.can("questions.bulk_publish")} />;
}

/** ADMIN-POLISH: each listed topic's subject (the same taxonomy read as Add questions; nothing about answers) — the Topic picker groups by it */
function withSubjects(items: QuestionReviewQueueItem[], tree: FactoryTaxonomy | null): QuestionReviewQueueItem[] {
  if (!tree) return items;
  const subject = new Map(tree.subjects.map((s) => [s.id, s.name]));
  const subjectOf = new Map(tree.topics.map((t) => [t.id, subject.get(t.subjectId) ?? null]));
  return items.map((i) => (i.topicId && subjectOf.get(i.topicId) ? { ...i, subjectName: subjectOf.get(i.topicId) } : i));
}

/** one import = several batches: the existing filtered read per batch, merged newest first */
async function readBatches(ids: string[]): Promise<{ success: boolean; data?: QuestionReviewQueueItem[] }> {
  const parts = await Promise.all(ids.map((batchId) => AdminQuestionFactoryService.listReviewQueue({ batchId, limit: 500 })));
  if (parts.some((p) => !p.success)) return { success: false };
  const data = parts.flatMap((p) => p.data ?? []).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { success: true, data };
}
