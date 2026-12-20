import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { AdminExamKnowledgeService } from "@/services/exam-knowledge/admin-exam-knowledge.service";
import { KnowledgeWrite, type WriteModule } from "@/components/admin/knowledge/knowledge-write";
import { loadKnowledgeExams, loadQueue } from "@/lib/admin/knowledge-data";
import { cleanId, cleanModuleKey } from "@/lib/admin/knowledge-view";

export const metadata: Metadata = { title: "Write a guide · Knowledge", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * ADMIN-UX-6: Knowledge › Write (?examId&cycleId&moduleKey — "Write" on Modules opens it with all three chosen). Guard
 * first. Only modules the registry marks APPLICABLE for this exam / cycle can be chosen (as before: the old "Author"
 * button was disabled otherwise); the reason is shown in plain words.
 */
export default async function KnowledgeWritePage({ searchParams }: { searchParams: Promise<{ examId?: string; cycleId?: string; moduleKey?: string }> }) {
  await requireAdminPage({ permission: "knowledge.edit", path: "/admin/knowledge/write" });
  const params = await searchParams;
  const { pickerExams, selected } = await loadKnowledgeExams(params.examId ?? null);
  const cycleId = selected && cleanId(params.cycleId) && selected.cycles.some((c) => c.id === params.cycleId) ? (params.cycleId as string) : null;
  const [workspace, queue] = await Promise.all([
    selected ? AdminExamKnowledgeService.getExamWorkspace(selected.id, cycleId).catch(() => null) : Promise.resolve(null),
    loadQueue(),
  ]);
  const modules: WriteModule[] = (workspace?.modules ?? []).map((m) => ({
    key: m.moduleKey,
    title: m.title,
    writable: m.applicability === "APPLICABLE",
    reason: m.applicability === "REQUIRES_CYCLE" ? "needs a cycle" : m.applicability === "NOT_APPLICABLE" ? "not for this exam" : m.applicability === "APPLICABLE" ? null : "not available yet",
  }));
  return (
    <KnowledgeWrite
      pickerExams={pickerExams}
      exam={selected ? { id: selected.id, name: selected.name, slug: selected.slug } : null}
      cycles={selected?.cycles ?? []}
      cycleId={cycleId}
      cycleYear={workspace?.cycle?.year ?? null}
      modules={modules}
      moduleKey={cleanModuleKey(params.moduleKey)}
      queueCount={queue.length}
    />
  );
}
