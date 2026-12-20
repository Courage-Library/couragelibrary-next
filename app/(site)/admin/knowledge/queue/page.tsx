import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { KnowledgeQueue, type QueueItem } from "@/components/admin/knowledge/knowledge-queue";
import { loadKnowledgeExams, loadQueue } from "@/lib/admin/knowledge-data";
import { cleanId } from "@/lib/admin/knowledge-view";
import { ExamModuleRegistry } from "@/services/exam-knowledge/exam-module-registry";
import type { ExamModuleKey } from "@/types/exam-knowledge";

export const metadata: Metadata = { title: "Queue · Knowledge", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * ADMIN-UX-6: Knowledge › Queue — every unpublished version across exams (?examId filters). Guard first. The list is the
 * service's getDraftsList (unchanged). One extra READ-ONLY lookup tells which approved versions already have a built
 * preview ("Ready to publish"); it selects only ids.
 */
export default async function KnowledgeQueuePage({ searchParams }: { searchParams: Promise<{ examId?: string }> }) {
  await requireAdminPage({ permission: "knowledge.review", path: "/admin/knowledge/queue" });
  const params = await searchParams;
  const examId = cleanId(params.examId);
  const [{ pickerExams }, list] = await Promise.all([loadKnowledgeExams(examId), loadQueue(examId)]);
  const approvedIds = list.filter((v) => v.reviewStatus === "APPROVED").map((v) => v.id);
  let built = new Set<string>();
  if (approvedIds.length) {
    const { data } = await createAdminServerSupabaseClient().from("exam_doc_versions").select("id").in("id", approvedIds).not("compiled_mdx", "is", null);
    built = new Set((data ?? []).map((r) => r.id));
  }
  const items: QueueItem[] = list.map((v) => ({
    id: v.id,
    versionNumber: v.versionNumber,
    reviewStatus: v.reviewStatus,
    isPublished: Boolean(v.isPublished),
    hasCompiledMdx: built.has(v.id),
    authorType: v.authorType ?? null,
    updatedAt: v.updatedAt,
    title: v.document?.title && !/^[A-Z_]+ - /.test(v.document.title) ? v.document.title : moduleTitle(v.document?.moduleKey),
    examName: v.document?.examName || "Exam",
  }));
  return <KnowledgeQueue items={items} pickerExams={pickerExams} examFilter={examId ?? ""} />;
}

function moduleTitle(key: string | null | undefined): string {
  if (!key) return "Exam guide";
  try {
    return ExamModuleRegistry.getModuleDefinition(key as ExamModuleKey).displayName;
  } catch {
    return "Exam guide";
  }
}
