"use client";

import { ExamErrorContent } from "@/components/errors/exam-error-content";

/* AUTH-FRAME-1: the error boundary inside the group, so an error keeps this group's frame.
 * RESIL-MOCK R6: the exam console's own variant of the shared ErrorContent card — no "Go Home" mid-test; "Resume test"
 * reloads, so the same attempt resumes with its answers (components/errors/exam-error-content.tsx). */
export default function ErrorBoundary(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ExamErrorContent {...props} />;
}
