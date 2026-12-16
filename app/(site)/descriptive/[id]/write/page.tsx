import React from "react";
import { notFound, redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { DescriptiveService } from "@/services/descriptive.service";
import { AnswerWritingClient } from "./writing-client";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function DescriptiveWritingPage({ params }: Props) {
  const { id } = await params;
  // PAGE-AUTH-REDIRECTS: the page's own guard (the middleware's 307 is only the first layer)
  const session = await getServerSession();
  if (session.state === "error") return <SessionUnavailable />;
  if (session.state === "none") redirect(loginRedirectPath(`/descriptive/${id}/write`));
  const question = await DescriptiveService.getDescriptiveQuestionDetail(id);

  if (!question) {
    notFound();
  }

  return <AnswerWritingClient question={question} />;
}
