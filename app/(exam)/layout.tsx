import { isCoinsEnabled } from "@/lib/coins/flag";
import { CoinsFlagProvider } from "@/lib/coins/flag-context";
// UI-2: the console's route stylesheet (mock + live consoles only; the root stylesheet does not grow)
import "@/components/assessment/exam-console.css";

/**
 * AUTH-FRAME-1 (owner 26 Dec 2026, Step 0 incl. exam focus): the exam console's own route group (NAV-1 §3 EXAM FOCUS: a
 * live attempt shows only the console — no visitor header, no sidebar, no bottom bar, no footer). Chosen by the ROUTE
 * GROUP, never the request path: entering the console from the app (router.push) and leaving it for the result renders
 * the right frame fresh. Frame only — the console, its timer, autosave, full screen, proctoring and submit are unchanged.
 * Reads no session, cookie or header (the pages do their own checks).
 */
export default function ExamLayout({ children }: { children: React.ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-dvh flex-1 outline-none" data-exam-focus="">
      <CoinsFlagProvider enabled={isCoinsEnabled()}>{children}</CoinsFlagProvider>
    </main>
  );
}
