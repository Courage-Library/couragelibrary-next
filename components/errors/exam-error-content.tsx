"use client";

import React, { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Container } from "@/components/ui/legacy/container";
import { Button } from "@/components/ui/legacy/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/legacy/card";
import { logger } from "@/lib/logger";

/**
 * RESIL-MOCK R6 — the error screen INSIDE the exam console (app/(exam)/error.tsx). Every page of this route group is a
 * test in progress, so:
 *   - no "Go Home": leaving mid-test is never offered here (the timer keeps running on the server);
 *   - "Resume test" reloads the page. A reload asks the server again: the SAME attempt resumes with the answers the
 *     server holds, and answers kept on this device but not yet confirmed are merged and sent again (player resume).
 *     reset() alone would re-render the same failed server data, so it is not used.
 * The look is the shared error card (ErrorContent) — the exam redesign is a later lane.
 */
export function ExamErrorContent({ error }: { error: Error & { digest?: string }; reset?: () => void }) {
  const pathname = usePathname() ?? "";
  useEffect(() => {
    logger.error("Exam console error boundary caught error", "ErrorBoundary", error);
  }, [error]);
  // the live-test player keeps no device copy of its answers (it is off: LIVE_TESTS) — only the mock player says so
  const liveTest = pathname.startsWith("/live-tests/");

  return (
    <div className="py-20 flex items-center justify-center min-h-[60vh]" data-exam-error="">
      <Container>
        <Card className="max-w-md mx-auto border-rose-100 shadow-md">
          <CardHeader>
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-xl mb-2">!</div>
            <CardTitle className="text-xl text-rose-900">Something went wrong on this screen</CardTitle>
            <CardDescription>
              {liveTest
                ? "Reload the test to continue. The timer keeps running."
                : "Your test is still open. Answers already saved are on the server, and the rest are kept on this device until they are sent. Resume the test to continue — the timer keeps running."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {error.digest && <p className="text-xs font-mono text-slate-400 bg-slate-50 p-2 rounded-lg border border-slate-100">Digest: {error.digest}</p>}
          </CardContent>
          <CardFooter className="flex gap-3">
            <Button variant="default" onClick={() => window.location.reload()} className="w-full min-h-12" data-resume-test="">
              Resume test
            </Button>
          </CardFooter>
        </Card>
      </Container>
    </div>
  );
}
