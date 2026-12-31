import React from "react";
import { redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { MistakeService, DrillSessionPayload } from "@/services/mistake.service";
import { MistakeDrillPageClient } from "./drill-client";
import { MockRulesService } from "@/services/mock-rules.service";
import { DRILL_WINDOW_COPY } from "@/lib/mocks/rules";

export const revalidate = 0; // Dynamic server

interface DrillPageProps {
  searchParams: Promise<{
    drillId?: string;
    subjectId?: string;
    topicId?: string;
    focus?: "ALL" | "UNRESOLVED" | "REPEATED" | "BOOKMARKED";
    vaultId?: string;
  }>;
}

export default async function MistakeDrillPage({ searchParams }: DrillPageProps) {
  // PAGE-AUTH-REDIRECTS: the page's own guard (the middleware's 307 is only the first layer)
  const session = await getServerSession();
  if (session.state === "error") return <SessionUnavailable />;
  if (session.state === "none") redirect(loginRedirectPath("/mistakes/drill"));
  const params = await searchParams;
  let initialDrill: DrillSessionPayload | null = null;

  if (params.drillId) {
    initialDrill = await MistakeService.getMistakeDrill(params.drillId);
  }

  // MOCK-RULES 2a (mockup tab 4): a Free-limited student sees the "latest 20" note (the database enforces the window)
  const [{ subjects, cognitiveTypes }, freeLimited] = await Promise.all([
    MistakeService.getAvailableFilterOptions(),
    MockRulesService.isFreeLimited(session.user.id),
  ]);

  return (
    <div data-no-glass="" className="py-8 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto min-h-[calc(100vh-4rem)]">
      <MistakeDrillPageClient
        initialDrill={initialDrill}
        initialSubjectId={params.subjectId}
        initialTopicId={params.topicId}
        initialFocus={params.focus}
        initialSingleVaultId={params.vaultId}
        subjects={subjects}
        cognitiveTypes={cognitiveTypes}
        freeWindowNote={
          freeLimited === true ? (
            // MOCK-RULES 2a (mockup tab 4): rendered here on the server, so the copy never enters the client bundle
            <p className="rounded-control border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-700" data-drill-window="">
              {DRILL_WINDOW_COPY.lead}
              <strong className="font-semibold text-slate-900">{DRILL_WINDOW_COPY.strong}</strong>
              {DRILL_WINDOW_COPY.tail}
            </p>
          ) : null
        }
      />
    </div>
  );
}
