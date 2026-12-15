import React from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";

/**
 * ADMIN-UX-11 (owner design 147) — small shared pieces of Admin › Content › Questions: the square status tag, the
 * filter chip, the Add questions sub-tab bar and the plain-language stage names. Server-safe (no hooks).
 */

/** a question version's lifecycle stage in plain words (the internal codes are never shown) */
export const STAGE_LABEL: Record<string, string> = {
  PUBLISHED: "Published",
  DRAFT: "Draft",
  CHANGES_REQUESTED: "Draft",
  IN_REVIEW: "In review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  SUPERSEDED: "Replaced",
};

/** how a question was added, in plain words */
export const ORIGIN_LABEL: Record<string, string> = {
  MANUAL: "Typed",
  AI_EXTERNAL: "Generated with AI",
  CSV_IMPORT: "Bulk import",
  LEGACY_UNKNOWN: "Older question",
};

export type TagTone = "green" | "blue" | "amber" | "red" | "muted" | "violet";
const TONE: Record<TagTone, string> = {
  green: "border-success-200 bg-success-50 text-success-800",
  blue: "border-primary-200 bg-primary-50 text-primary-800",
  amber: "border-warning-200 bg-warning-50 text-warning-800",
  red: "border-danger-200 bg-danger-50 text-danger-800",
  muted: "border-line bg-ink-50 text-ink-700",
  violet: "border-accent-200 bg-accent-50 text-accent-800",
};

/** a SQUARE status tag (design 147: square corners, never a pill) */
export function SquareTag({ tone, children, title }: { tone: TagTone; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex shrink-0 items-center rounded-none border px-1.5 py-0.5 text-[12px] font-semibold leading-4", TONE[tone])} data-square-tag="">
      {children}
    </span>
  );
}

export function stageTone(stage: string | null | undefined, archived = false): TagTone {
  if (archived) return "muted";
  switch (stage) {
    case "PUBLISHED":
      return "green";
    case "IN_REVIEW":
      return "blue";
    case "APPROVED":
      return "violet";
    case "REJECTED":
      return "red";
    default:
      return "amber";
  }
}

/** a filter chip (aria-pressed); 44 px target */
export function chipClass(active: boolean) {
  return cn(
    "focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-control border px-3 text-[13px] font-semibold",
    active ? "border-primary-700 bg-primary-50 text-primary-800" : "border-line bg-surface text-fg-secondary hover:border-primary-200 hover:text-fg",
  );
}

// BULK-IMPORTER-2 (decision 157): Add questions keeps two ways (Type a question · Generate with AI); the bulk importer
// is its OWN page (Content / Questions / Add questions / Bulk importer), opened by the "Bulk import" link beside them.
export const ADD_TABS = [
  { key: "type", label: "Type a question", href: "/admin/questions/add" },
  { key: "generate", label: "Generate with AI", href: "/admin/questions/add/generate" },
] as const;
export type AddTabKey = (typeof ADD_TABS)[number]["key"];
export const BULK_IMPORTER_HREF = "/admin/questions/add/bulk";

/** Add questions › sub-tabs (real pages, so a link / reload keeps the place) + the link to the bulk importer page */
export function AddQuestionsTabs({ active }: { active: AddTabKey }) {
  return (
    <nav aria-label="Ways to add questions" className="flex flex-wrap items-center gap-2 border-b border-line pb-3" data-add-tabs="">
      {ADD_TABS.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === active ? "page" : undefined}
          className={chipClass(t.key === active)}
        >
          {t.label}
        </Link>
      ))}
      <Link href={BULK_IMPORTER_HREF} className={cn(chipClass(false), "sm:ml-auto")} data-add-bulk-link="">
        Bulk import →
      </Link>
    </nav>
  );
}

/** Add questions: the page title + the three ways to add (no primary here — each way has its own one primary) */
export function AddQuestionsShell({ active, children }: { active: AddTabKey; children: React.ReactNode }) {
  return (
    <div className="max-w-7xl space-y-5 pb-16" data-add-questions="">
      <header>
        <h1 className="text-[28px] font-bold leading-tight text-fg">Add questions</h1>
        <p className="mt-1 max-w-3xl text-[14px] text-fg-secondary">Type one, generate a set with AI, or import a CSV. Every new question is a draft until Review.</p>
      </header>
      <AddQuestionsTabs active={active} />
      {children}
    </div>
  );
}

/** "Imported / saved as drafts → go to Review" (owner D1: the wording matches what really happens) */
export function GoToReview({ count, what }: { count: number; what: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-[14px] text-fg" role="status">
      <span>
        {count} {what} saved as {count === 1 ? "a draft" : "drafts"}.
      </span>
      <Link href="/admin/questions/review" className="focus-ring font-semibold text-link underline-offset-2 hover:underline">
        Go to Review →
      </Link>
    </p>
  );
}
