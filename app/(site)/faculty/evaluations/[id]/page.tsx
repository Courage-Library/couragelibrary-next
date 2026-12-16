import React from "react";
import { notFound } from "next/navigation";
import { requireFacultyPage } from "@/lib/auth/require-faculty";
import { DescriptiveService } from "@/services/descriptive.service";
import { FacultyEvalConsoleClient } from "./eval-console-client";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function FacultyEvalConsolePage({ params }: Props) {
  const { id } = await params;
  // PAGE-AUTH-REDIRECTS: fn_can_evaluate_submission for THIS submission, before anything is read
  await requireFacultyPage({ path: `/faculty/evaluations/${id}`, submissionId: id });
  const detail = await DescriptiveService.getSubmissionDetail(id);

  if (!detail || !detail.canEvaluate) {
    notFound();
  }

  return <FacultyEvalConsoleClient detail={detail} />;
}
