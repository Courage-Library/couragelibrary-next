import React from "react";
import { notFound, redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { InstituteService } from "@/services/institute.service";
import { BatchDashboardClient } from "./batch-client";

interface Props {
  params: Promise<{ slug: string; batchId: string }>;
}

export default async function BatchDashboardPage({ params }: Props) {
  const { slug, batchId } = await params;
  // PAGE-AUTH-REDIRECTS: the page's own guard (the middleware's 307 is only the first layer)
  const session = await getServerSession();
  if (session.state === "error") return <SessionUnavailable />;
  if (session.state === "none") redirect(loginRedirectPath(`/institutes/${slug}/batches/${batchId}`));
  const batchDetail = await InstituteService.getBatchDetail(batchId);

  if (!batchDetail) {
    notFound();
  }

  return <BatchDashboardClient batchDetail={batchDetail} />;
}
