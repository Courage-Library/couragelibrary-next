import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminQuestionManager } from "@/components/admin/admin-question-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { toPickerExams, type PickerMeta } from "@/lib/admin/exam-picker-core";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{
    category?: string;
    pattern?: string;
    section?: string;
    topic?: string;
    question?: string;
  }>;
}

export default async function AdminQuestionsPage({ searchParams }: Props) {
  await requireAdminPage({ permission: "questions.view", path: "/admin/questions" });
  const params = await searchParams;
  const data = await AdminService.getAdminQuestionsWithHierarchy();
  // ADMIN-UX-11: the shared exam picker's list from the Bank's own exams read (category embedded — no extra query);
  // internal (QA) exams hidden unless a link selects one (the ADMIN-UX-2 D3 rule)
  const meta = new Map<string, PickerMeta>(
    data.taxonomy.exams.map((e) => [e.id, { slug: e.slug, isActive: e.isActive, categoryId: e.categoryId, categoryName: e.categoryName, categoryOrder: e.categoryOrder, isInternal: e.isInternal }]),
  );
  const keep = data.taxonomy.exams.find((e) => e.id === params.category || e.slug === params.category)?.id ?? null;
  const pickerExams = toPickerExams(data.taxonomy.exams.map((e) => ({ id: e.id, title: e.title, isActive: e.isActive, slug: e.slug })), meta, keep);

  return (
    <AdminQuestionManager
      questions={data.questions}
      taxonomy={data.taxonomy}
      kpis={data.kpis}
      pickerExams={pickerExams}
      initialCategory={params.category}
      initialPattern={params.pattern}
      initialSection={params.section}
      initialTopic={params.topic}
      initialQuestionId={params.question}
    />
  );
}
