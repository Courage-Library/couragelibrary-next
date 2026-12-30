"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * RESIL-MOCK R6 — the error screen INSIDE the exam console (app/(exam)/error.tsx). Every page of this route group is a
 * test in progress, so:
 *   - no "Go Home": leaving mid-test is never offered here (the timer keeps running on the server);
 *   - "Resume test" RELOADS the page: the server is asked again, the SAME attempt resumes with the answers it holds,
 *     and answers kept on this device but not yet confirmed are merged and sent again (player resume). reset() alone
 *     would re-render the same failed server data.
 * Same look as the shared error card (components/errors/error-content.tsx), written with plain elements and the same
 * classes so the exam console loads no extra UI code (ROUTE-JS-BUDGET) and the legacy-primitive ledger is unchanged.
 * The live-test player keeps no device copy of its answers (LIVE_TESTS off): its copy says only that the timer runs.
 */
export function ExamErrorContent({ error }: { error: Error & { digest?: string }; reset?: () => void }) {
  const live = (usePathname() ?? "").startsWith("/live-tests/");
  useEffect(() => {
    console.error("[exam] error boundary", error.digest ?? "");
  }, [error]);

  return (
    <div className="py-20 flex items-center justify-center min-h-[60vh]" data-exam-error="">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="rounded-2xl border bg-white p-6 shadow-md max-w-md mx-auto border-rose-100">
          <div className="flex flex-col space-y-1.5 pb-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-xl mb-2">!</div>
            <h3 className="font-bold tracking-tight text-xl text-rose-900">Something went wrong on this screen</h3>
            <p className="text-sm text-slate-500">
              {live
                ? "Reload the test to continue. The timer keeps running."
                : "Your test is still open. Saved answers are on the server; the rest are kept on this device. Resume the test to continue — the timer keeps running."}
            </p>
          </div>
          {error.digest && <p className="text-xs font-mono text-slate-400 bg-slate-50 p-2 rounded-lg border border-slate-100">Digest: {error.digest}</p>}
          <div className="flex items-center pt-4 border-t border-slate-100 gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center font-medium bg-brand text-white hover:bg-brand-hover shadow-sm h-12 px-6 text-base rounded-xl w-full min-h-12"
              data-resume-test=""
            >
              Resume test
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
