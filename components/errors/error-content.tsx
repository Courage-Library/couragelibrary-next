"use client";

import React, { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Container } from "@/components/ui/legacy/container";
import { Button } from "@/components/ui/legacy/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/legacy/card";
import { logger } from "@/lib/logger";

/**
 * The error-boundary content, shared by the root and the route-group error.tsx files (PERF-HOME-1).
 * RESIL-MOCK R6 — `exam` (app/(exam)/error.tsx): every page there is a test in progress, so no "Go Home" (leaving
 * mid-test is never offered; the timer keeps running on the server) and "Resume test" RELOADS the page: the server is
 * asked again, the same attempt resumes with its answers, and answers kept on this device are merged and sent again.
 * reset() alone would re-render the same failed server data. The live-test player keeps no device copy (LIVE_TESTS off),
 * so its copy says only that the timer keeps running.
 */
export function ErrorContent({
  error,
  reset,
  exam = false,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  exam?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const liveTest = exam && pathname.startsWith("/live-tests/");
  useEffect(() => {
    logger.error("Route Error Boundary caught error", "ErrorBoundary", error);
  }, [error]);

  return (
    <div className="py-20 flex items-center justify-center min-h-[60vh]" data-exam-error={exam ? "" : undefined}>
      <Container>
        <Card className="max-w-md mx-auto border-rose-100 shadow-md">
          <CardHeader>
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-xl mb-2">
              !
            </div>
            <CardTitle className="text-xl text-rose-900">{exam ? "Something went wrong on this screen" : "Something went wrong"}</CardTitle>
            <CardDescription>
              {!exam
                ? "An unexpected error occurred while loading this page."
                : liveTest
                  ? "Reload the test to continue. The timer keeps running."
                  : "Your test is still open. Answers already saved are on the server, and the rest are kept on this device until they are sent. Resume the test to continue — the timer keeps running."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {error.digest && (
              <p className="text-xs font-mono text-slate-400 bg-slate-50 p-2 rounded-lg border border-slate-100">
                Digest: {error.digest}
              </p>
            )}
          </CardContent>
          {exam ? (
            <CardFooter className="flex gap-3">
              <Button variant="default" onClick={() => window.location.reload()} className="w-full min-h-12" data-resume-test="">
                Resume test
              </Button>
            </CardFooter>
          ) : (
            <CardFooter className="flex gap-3">
              <Button variant="default" onClick={() => reset()} className="w-full">
                Try Again
              </Button>
              <Button variant="outline" onClick={() => (window.location.href = "/")} className="w-full">
                Go Home
              </Button>
            </CardFooter>
          )}
        </Card>
      </Container>
    </div>
  );
}
