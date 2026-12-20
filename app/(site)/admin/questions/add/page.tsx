import React from "react";
import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { AddQuestionsShell } from "@/components/admin/questions/question-ui";
import { TypeQuestionForm } from "@/components/admin/questions/type-question-form";
import { loadAddQuestionsData } from "./load";

export const metadata: Metadata = { title: "Add questions | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * ADMIN-UX-11 (owner design 147) — Questions › Add questions › TYPE A QUESTION. Admin + staff (the question bank's
 * people, as before). Saves through the existing draft path; nothing is published here.
 *
 * ADMIN-UX-12 (owner D5): a pattern section's "Add questions" opens this page with ?category=<exam id or slug> and
 * ?section=<subject id> (&subject=<subject name>, used when the id is not in this list): the form starts on that exam
 * and section. Unknown values are ignored (the form starts empty, as before).
 */
const norm = (s: string) => s.trim().toLowerCase();

export default async function AddQuestionPage({ searchParams }: { searchParams: Promise<{ category?: string; section?: string; subject?: string }> }) {
  await requireAdminPage({ permission: "questions.add", path: "/admin/questions/add" });
  const params = await searchParams;
  const [{ taxonomy, taxonomyError, pickerExams }, flagged] = await Promise.all([
    loadAddQuestionsData(),
    // the exams that need a subtopic before publishing (exams.require_subtopic_on_publish — the subtopic map's own rule)
    createAdminServerSupabaseClient().from("exams").select("id").eq("require_subtopic_on_publish", true).limit(50),
  ]);
  const initialExamId = taxonomy.exams.find((e) => e.id === params.category || e.slug === params.category)?.id ?? "";
  const initialSubjectId =
    taxonomy.subjects.find((s) => s.id === params.section)?.id ??
    (params.subject ? taxonomy.subjects.find((s) => norm(s.name) === norm(params.subject as string))?.id : undefined) ??
    "";
  return (
    <AddQuestionsShell active="type">
      {taxonomyError && <p role="alert" className="text-[14px] font-semibold text-danger-700">{taxonomyError}</p>}
      <TypeQuestionForm taxonomy={taxonomy} pickerExams={pickerExams} requireSubtopicExamIds={(flagged.data ?? []).map((e) => e.id)} initialExamId={initialExamId} initialSubjectId={initialSubjectId} />
    </AddQuestionsShell>
  );
}
