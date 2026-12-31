"use client";

import { ErrorContent } from "@/components/errors/error-content";

/* UI-0: the error boundary inside the focus group, so an error keeps this group's frame (as app/(exam)/error.tsx) */
export default function ErrorBoundary(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorContent {...props} />;
}
