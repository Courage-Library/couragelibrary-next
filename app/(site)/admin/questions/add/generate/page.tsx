import React from "react";
import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { AddQuestionsShell } from "@/components/admin/questions/question-ui";
import { GenerateQuestions } from "@/components/admin/questions/generate-questions";
import { loadAddQuestionsData } from "../load";

export const metadata: Metadata = { title: "Generate questions with AI | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export const revalidate = 0;

/** ADMIN-UX-11 — Questions › Add questions › GENERATE WITH AI (the old Drafts › Generate + Import, same actions). */
export default async function GenerateQuestionsPage() {
  await requireAdminPage({ permission: "questions.add", path: "/admin/questions/add/generate" });
  const { taxonomy, taxonomyError, pickerExams } = await loadAddQuestionsData();
  return (
    <AddQuestionsShell active="generate">
      {taxonomyError && <p role="alert" className="text-[14px] font-semibold text-danger-700">{taxonomyError}</p>}
      <GenerateQuestions taxonomy={taxonomy} pickerExams={pickerExams} />
    </AddQuestionsShell>
  );
}
