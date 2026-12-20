import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { SubtopicMapService } from "@/services/questions/subtopic-map.service";
import { SubtopicMapReview } from "@/components/admin/questions/subtopic-map-review";

export const metadata: Metadata = { title: "Question subtopics | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * QUESTION-SUBTOPIC-MAP (migration 164): Questions › Subtopics — every question of an exam that requires a subtopic
 * before publishing (exams.require_subtopic_on_publish; today SSC GD) gets its subtopic. Grouped by topic: keyword and AI
 * suggestions to approve, change or skip in bulk. Admin + staff (the question bank's people).
 */
export default async function QuestionSubtopicsPage() {
  await requireAdminPage({ permission: "questions.edit", path: "/admin/questions/subtopics" }); // first
  const r = await SubtopicMapService.screen();
  return <SubtopicMapReview screen={r.success ? r.data : null} loadError={r.success ? null : r.error} />;
}
