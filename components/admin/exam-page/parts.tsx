"use client";

import type { ReactNode } from "react";
import { StudioPageHeader, StudioPanel, studioQuietAction } from "@/components/admin/studio/studio-page";
import { btnPrimary } from "@/components/admin/exam-onboarding/exams-ui";

/** ADMIN-UX-17: one tab's card — heading, one plain line, quiet actions on the right. */
export function TabCard({ title, description, actions, primary, children }: { title: string; description: string; actions?: ReactNode; primary?: ReactNode; children: ReactNode }) {
  return (
    <StudioPanel className="flex flex-col gap-4">
      <StudioPageHeader level={2} title={title} description={description} actions={actions} primary={primary} />
      {children}
    </StudioPanel>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-control border border-danger-200 bg-danger-50 p-3 text-body-sm text-danger-800">
      {children}
    </p>
  );
}

export const CHECKING_LABEL = "Checking…";

/**
 * EXAM-CHECK-SYLLABUS-READ: a Reload that visibly re-runs the server reads (router.refresh in a transition) — "Checking…"
 * and off while it runs, then the page shows the new result.
 */
export function ReloadButton({ onReload, checking, className, children, ...data }: { onReload: () => void; checking: boolean; className: string; children: ReactNode; "data-fix"?: string }) {
  return (
    <button type="button" className={className} onClick={onReload} disabled={checking} aria-busy={checking} data-reload={checking ? "checking" : "idle"} {...data}>
      {checking ? CHECKING_LABEL : children}
    </button>
  );
}

/** a read failed: say so (never "none yet"), with a way to try again */
export function Unreadable({ children, onReload, checking }: { children: ReactNode; onReload: () => void; checking: boolean }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-danger-200 bg-danger-50 px-4 py-2 text-body-sm text-danger-800" data-unreadable="">
      <span>{children}. This does not mean it is missing.</span>
      <ReloadButton className={studioQuietAction} onReload={onReload} checking={checking}>
        Reload
      </ReloadButton>
    </div>
  );
}

export const hint = "text-caption text-cl-slate";

/** Save is on only while the tab has changes (X-10). */
export function SaveRow({ dirty, saving, note }: { dirty: boolean; saving: boolean; note?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3" data-save-row="">
      {note && <p className="mr-auto text-body-sm text-cl-slate">{note}</p>}
      <p role="status" className="text-body-sm text-cl-slate">
        {dirty ? "You have unsaved changes" : "No unsaved changes"}
      </p>
      <button type="submit" className={btnPrimary} disabled={!dirty || saving} data-tab-save="">
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
