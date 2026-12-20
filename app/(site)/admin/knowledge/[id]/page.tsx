import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { AdminExamKnowledgeService } from "@/services/exam-knowledge/admin-exam-knowledge.service";
import { ExamModuleRegistry } from "@/services/exam-knowledge/exam-module-registry";
import { loadSavedReviewChecks } from "@/services/exam-knowledge/knowledge-approval.server";
import { KnowledgeDocument, type DocumentDetail } from "@/components/admin/knowledge/knowledge-document";
import { KNOWLEDGE_ROUTES, cleanId, docStage, docTitle, modulesHref } from "@/lib/admin/knowledge-view";
import type { ExamModuleKey } from "@/types/exam-knowledge";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";

export const metadata: Metadata = { title: "Guide · Knowledge", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * ADMIN-UX-6: one document version (/admin/knowledge/<version id>; the segment is [id], as every admin record page). Guard first (staff + admin, as before). The read is
 * the service's getDocumentDetail (unchanged); an id that is not a UUID-like value, or no such version, is a 404.
 * ADMIN-SEC-1: in review, the checklist shows the signed-in reviewer's SAVED points (saved after the version's last change).
 */
export default async function KnowledgeDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAdminPage({ permission: "knowledge.edit", path: "/admin/knowledge" });
  const id = cleanId((await params).id);
  if (!id) notFound();
  const detail = (await AdminExamKnowledgeService.getDocumentDetail(id).catch(() => null)) as DocumentDetail | null;
  if (!detail?.version || !detail.document) {
    // e.g. a draft that was deleted from the Queue (as the syllabus version page does)
    return (
      <div className="flex flex-col gap-3" data-knowledge-screen="missing">
        <StudioPageHeader title="Guide not found" description="It may have been deleted (only drafts can be deleted)." />
        <Link href={KNOWLEDGE_ROUTES.queue} className="focus-ring w-fit rounded-badge text-body-sm font-semibold text-cl-blue-text underline underline-offset-2">
          Back to the Queue
        </Link>
      </div>
    );
  }
  const key = detail.document.module_key as ExamModuleKey;
  let registryName: string | null = null;
  let moduleSlug: string | null = null;
  try {
    registryName = ExamModuleRegistry.getModuleDefinition(key).displayName;
    moduleSlug = ExamModuleRegistry.getModuleSlug(key);
  } catch {
    // unknown module key: the page still shows the payload title or "Exam guide" — never the raw code
  }
  const published = docStage(detail.version) === "PUBLISHED";
  const savedChecks =
    docStage(detail.version) === "REVIEW"
      ? await loadSavedReviewChecks({ versionId: detail.version.id, actorId: ctx.userId, sinceIso: detail.version.updated_at }).catch(() => [])
      : [];
  return (
    <KnowledgeDocument
      detail={detail}
      savedChecks={savedChecks}
      moduleName={docTitle(null, registryName)}
      moduleSlug={moduleSlug}
      backHref={published ? modulesHref({ examId: detail.document.exam_id, cycleId: detail.document.exam_cycle_id }) : KNOWLEDGE_ROUTES.queue}
      backLabel={published ? "Modules" : "Queue"}
    />
  );
}
