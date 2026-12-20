import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { ExamIntakeService } from "@/services/syllabus/exam-intake.service";
import { ExamScreenView } from "@/components/admin/syllabus/exam-intake/exam-screen";

export const metadata: Metadata = { title: "Exam syllabus | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** EXAM-INTAKE-1 E2 screen 2: one exam — the pattern (read-only), the subject checklist, publish. ADMIN ONLY. */
export default async function ExamSyllabusPage({ params, searchParams }: { params: Promise<{ examId: string }>; searchParams: Promise<{ pattern?: string }> }) {
  await requireAdminPage({ permission: "syllabus.intake", path: "/admin/syllabus" }); // first; admin only (decisions write the master tree)
  const { examId } = await params;
  const { pattern } = await searchParams;
  const r = await ExamIntakeService.examScreen(examId, pattern ?? null);
  if (!r.success && r.code === "NOT_FOUND") notFound();
  return r.success ? <ExamScreenView screen={r.data} loadError={null} /> : <ExamScreenView screen={null} loadError={r.error} />;
}
