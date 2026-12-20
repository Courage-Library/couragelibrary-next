import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { AdminExamKnowledgeService } from "@/services/exam-knowledge/admin-exam-knowledge.service";
import { KnowledgeModules } from "@/components/admin/knowledge/knowledge-modules";
import { loadKnowledgeExams, loadQueue } from "@/lib/admin/knowledge-data";
import { cleanId, moduleRow } from "@/lib/admin/knowledge-view";

export const metadata: Metadata = { title: "Knowledge", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * ADMIN-UX-6 (owner decision 139): Exams › Knowledge — Modules tab. Staff + admin (as before). Guard first; then the same
 * reads the old studio used (getExamsAndCycles, getExamWorkspace, getDraftsList for the Queue count). Read only.
 */
export default async function KnowledgeModulesPage({ searchParams }: { searchParams: Promise<{ examId?: string; cycleId?: string }> }) {
  await requireAdminPage({ permission: "knowledge.edit", path: "/admin/knowledge" });
  const params = await searchParams;
  const { pickerExams, selected } = await loadKnowledgeExams(params.examId ?? null);
  const cycleId = selected && cleanId(params.cycleId) && selected.cycles.some((c) => c.id === params.cycleId) ? (params.cycleId as string) : null;
  const [workspace, queue] = await Promise.all([
    selected ? AdminExamKnowledgeService.getExamWorkspace(selected.id, cycleId).catch(() => null) : Promise.resolve(null),
    loadQueue(),
  ]);
  return (
    <KnowledgeModules
      pickerExams={pickerExams}
      examId={selected?.id ?? null}
      examSlug={selected?.slug ?? null}
      cycles={selected?.cycles ?? []}
      cycleId={cycleId}
      cycleYear={workspace?.cycle?.year ?? null}
      rows={(workspace?.modules ?? []).map(moduleRow)}
      queueCount={queue.length}
      loadError={selected && !workspace ? "The modules of this exam could not be loaded. Try again." : null}
    />
  );
}
