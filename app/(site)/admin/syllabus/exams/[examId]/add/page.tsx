import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { buildSubjectPrompt, isHindiLanguageSubject } from "@/lib/syllabus/exam-intake-contract";
import { ExamIntakeService } from "@/services/syllabus/exam-intake.service";
import { AddSubjectView } from "@/components/admin/syllabus/exam-intake/add-subject";

export const metadata: Metadata = { title: "Add a subject | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** EXAM-INTAKE-1 E2 screen 3: add (or update) ONE subject of ONE exam — copy the prompt, paste the answer, check. ADMIN ONLY. */
export default async function AddSubjectPage({ params, searchParams }: { params: Promise<{ examId: string }>; searchParams: Promise<{ pattern?: string; subject?: string }> }) {
  await requireAdminPage({ permission: "syllabus.intake", path: "/admin/syllabus" }); // first; admin only
  const { examId } = await params;
  const { pattern, subject } = await searchParams;
  if (!pattern || !subject) return <AddSubjectView screen={null} prompt="" loadError="Choose a subject on the exam's page first." />;
  const r = await ExamIntakeService.addScreen(examId, pattern, subject);
  if (!r.success && r.code === "NOT_FOUND") notFound();
  if (!r.success) return <AddSubjectView screen={null} prompt="" loadError={r.error} />;
  const a = r.data;
  const prompt = buildSubjectPrompt({
    examTitle: a.exam.title,
    examSlug: a.exam.slug,
    cycleYear: a.pattern.cycleYear || null,
    tierLabel: a.pattern.tierName,
    subjectName: a.subject.name,
    sectionQuestions: a.subject.questions,
    preferred: a.preferred,
    hindiSubject: isHindiLanguageSubject({ name: a.subject.name, slug: a.subject.slug }),
  });
  return <AddSubjectView screen={a} prompt={prompt} loadError={null} />;
}
