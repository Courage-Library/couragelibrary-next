import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { legacyKnowledgeTarget } from "@/lib/admin/knowledge-view";

export const dynamic = "force-dynamic";

/**
 * ADMIN-UX-6 (owner decision 139): Knowledge moved to its own sidebar item, /admin/knowledge. This old address keeps
 * every link working (onboarding, the exams list, the add-exam dialog, bookmarks): the guard runs FIRST (same options as
 * before), then the old query — including ?tab= deep links, ?versionId, ?mode=EDIT and ?moduleKey — is mapped to the new
 * page by legacyKnowledgeTarget (only clean ids / module keys are carried over).
 */
export default async function LegacyExamKnowledgePage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage({ permission: "knowledge.edit", path: "/admin/exams/knowledge" });
  const params = searchParams ? await searchParams : {};
  redirect(legacyKnowledgeTarget(params));
}
