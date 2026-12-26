"use client";

import { ErrorContent } from "@/components/errors/error-content";

/* AUTH-FRAME-1: the error boundary inside the group, so an error keeps this group's frame */
export default function ErrorBoundary(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorContent {...props} />;
}
