"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { LogoDrawer } from "@/components/admin/logos/logo-drawer";
import type { ExamLogo } from "@/lib/logos/exam-logo";

/**
 * EXAM-LOGO-1 + LOGO-UX-1: an exam's OWN logo (optional; wins over its conducting body's), in the same drawer as a
 * body's logo. Admin only; same upload rules (resized in the browser, re-encoded, audited, alt text).
 * ADMIN-UX-3: opened from the exam row's ⋯ menu ("Change logo (advanced)") instead of a link on every card; the drawer,
 * its actions and their server-side admin guard are unchanged.
 */
export function ExamLogoDrawer({
  examId,
  examTitle,
  bodyName,
  current,
  onClose,
  onDone,
}: {
  examId: string;
  examTitle: string;
  bodyName: string;
  current: ExamLogo | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const router = useRouter();
  return (
    <LogoDrawer
      open
      onClose={onClose}
      mode={{ kind: "EXAM", id: examId, name: examTitle, bodyName }}
      current={current}
      previewExamTitle={examTitle}
      canRemove
      onDone={(d) => {
        onDone(d.action === "removed" ? `${examTitle} shows its body's logo again.` : `${examTitle} now shows its own logo.`);
        router.refresh();
      }}
    />
  );
}
