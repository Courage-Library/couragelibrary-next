"use client";

import { ErrorContent } from "@/components/errors/error-content";

/* AUTH-FRAME-1: the error boundary inside the group, so an error keeps this group's frame.
 * RESIL-MOCK R6: the exam variant of the shared ErrorContent — no "Go Home" mid-test; "Resume test" reloads, so the same
 * attempt resumes with its answers. */
export default function ErrorBoundary(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorContent {...props} exam />;
}
