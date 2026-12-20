import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { ExamIntakeService } from "@/services/syllabus/exam-intake.service";
import { ReviewSubjectView } from "@/components/admin/syllabus/exam-intake/review-subject";

export const metadata: Metadata = { title: "Review a subject | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** EXAM-INTAKE-1 E2 screen 4: review one subject paste, then add it to the exam's draft. ADMIN ONLY. */
export default async function ReviewSubjectPage({ params }: { params: Promise<{ examId: string; sessionId: string }> }) {
  await requireAdminPage({ permission: "syllabus.intake", path: "/admin/syllabus" }); // first; admin only (decisions write the master tree)
  const { examId, sessionId } = await params;
  const r = await ExamIntakeService.review(sessionId);
  if (!r.success && r.code === "NOT_FOUND") notFound();
  if (r.success && r.data.exam.id !== examId) notFound();
  return r.success ? <ReviewSubjectView screen={r.data} loadError={null} /> : <ReviewSubjectView screen={null} loadError={r.error} />;
}
