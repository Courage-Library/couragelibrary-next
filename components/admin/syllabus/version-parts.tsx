"use client";

import { useState } from "react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { card } from "@/components/admin/syllabus/syllabus-ui";
import type { CheckItem, CheckKind, Summary } from "@/lib/syllabus/version-view";
import { WEIGHTAGE_TIER_LABEL, type SyllabusVersionRow, type SyllabusWeightageTier } from "@/types/syllabus";

/**
 * ADMIN-UX-2 · Screen 2 (owner decision 134, Design System v2 on the v3 palette): the version page's display pieces.
 * Priority: High yield = blue tint; Core / Moderate = neutral; Low / Optional = outline. No timer or coin colours here.
 */

export const linkBtn =
  "adm-btn-text focus-ring inline-flex min-h-12 items-center rounded-badge px-1 text-body-sm font-semibold text-cl-blue-text underline-offset-2 transition-colors duration-120 ease-standard hover:underline";

export function StatusPill({ version, status }: { version: Pick<SyllabusVersionRow, "is_active">; status: SyllabusVersionRow["status"] }) {
  const live = status === "PUBLISHED" && version.is_active;
  const label = live ? "Live" : status === "PUBLISHED" ? "Published" : status === "DRAFT" ? "Draft" : "Archived";
  return (
    <span
      data-status-pill=""
      className={cn(
        "inline-flex items-center gap-1.5 rounded-badge border px-2.5 py-1 align-middle font-sans text-caption font-semibold",
        live && "border-cl-result-green-surface bg-cl-result-green-surface text-cl-result-green-text",
        status === "DRAFT" && "border-warning-200 bg-warning-50 text-warning-800",
        !live && status !== "DRAFT" && "border-cl-line bg-cl-white text-cl-slate",
      )}
    >
      {live && <span aria-hidden="true" className="size-2 rounded-full bg-cl-result-green-text" />}
      {status === "DRAFT" && <span aria-hidden="true" className="size-2 rounded-full bg-warning-800" />}
      {label}
    </span>
  );
}

const PRIORITY_TONE: Record<SyllabusWeightageTier, string> = {
  HIGH_YIELD: "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text",
  CORE: "border-cl-cloud bg-cl-cloud text-cl-charcoal",
  MODERATE: "border-cl-cloud bg-cl-cloud text-cl-charcoal",
  LOW: "border-cl-line bg-transparent text-cl-slate",
  OPTIONAL: "border-cl-line bg-transparent text-cl-slate",
};

export function PriorityPill({ tier }: { tier: SyllabusWeightageTier | null }) {
  if (!tier) return <span className="text-caption text-cl-slate">Not set</span>;
  return (
    <span data-priority={tier} className={cn("inline-flex whitespace-nowrap rounded-badge border px-2 py-0.5 text-caption font-semibold", PRIORITY_TONE[tier])}>
      {WEIGHTAGE_TIER_LABEL[tier]}
    </span>
  );
}

export function SummaryStrip({ summary }: { summary: Summary }) {
  const tiles: Array<{ n: string; label: string; warn?: boolean }> = [
    { n: String(summary.sections), label: "Sections" },
    { n: String(summary.units), label: "Units" },
    { n: String(summary.subtopics), label: "Subtopics" },
    { n: summary.questionsPerPaper ?? "—", label: "Questions per paper" },
    { n: summary.noQuestions === null ? "—" : String(summary.noQuestions), label: "Units with no questions", warn: (summary.noQuestions ?? 0) > 0 },
    { n: summary.noLesson === null ? "—" : String(summary.noLesson), label: "Units with no lesson", warn: (summary.noLesson ?? 0) > 0 },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" data-summary-strip="">
      {tiles.map((t) => (
        <div
          key={t.label}
          data-warn={t.warn ? "" : undefined}
          className={cn("flex flex-col-reverse gap-1 rounded-card border px-4 py-3", t.warn ? "border-warning-200 bg-warning-50" : "border-cl-line bg-cl-white")}
        >
          <dt className={cn("text-caption", t.warn ? "text-warning-800" : "text-cl-slate")}>{t.label}</dt>
          <dd className={cn("font-heading text-h3 font-semibold", t.warn ? "text-warning-800" : "text-cl-charcoal")}>{t.n}</dd>
        </div>
      ))}
    </dl>
  );
}

const CHIP_LABEL: Record<Exclude<CheckKind, "ERROR">, string> = { LOOK: "Needs a look", NO_QUESTIONS: "No questions", NO_LESSON: "No lesson" };
const PAGE = 5;

function CheckLine({ item, tone, onGo }: { item: CheckItem; tone: "error" | "plain"; onGo: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const cut = item.short !== item.reason;
  return (
    <li data-check-line="" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-body-sm", tone === "error" && "rounded-control border border-danger-200 bg-danger-50 px-3 text-danger-800")}>
      <span className="min-w-0 flex-1 basis-60">
        <b className="font-semibold">{item.name}</b> <span className={tone === "error" ? "" : "text-cl-slate"}>{open || !cut ? item.reason : item.short}</span>
      </span>
      {cut && (
        <button type="button" className={linkBtn} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Show less" : "Show all"}
          <span className="sr-only"> for {item.name}</span>
        </button>
      )}
      {item.nodeId && (
        <button type="button" className={linkBtn} onClick={() => onGo(item.nodeId as string)} data-go-to-unit="">
          Go to unit<span className="sr-only">: {item.name}</span>
        </button>
      )}
    </li>
  );
}

export function ChecksCard({
  checks,
  hasReport,
  checkedLabel,
  caLinkedNames,
  coverageHref,
  onGo,
}: {
  checks: Record<CheckKind, CheckItem[]>;
  hasReport: boolean;
  checkedLabel: string;
  caLinkedNames: string[];
  coverageHref: string;
  onGo: (id: string) => void;
}) {
  const kinds = ["LOOK", "NO_QUESTIONS", "NO_LESSON"] as const;
  const [filter, setFilter] = useState<(typeof kinds)[number]>(() => kinds.find((k) => checks[k].length) ?? "LOOK");
  const [all, setAll] = useState(false);
  const items = checks[filter];
  const shown = all ? items : items.slice(0, PAGE);
  const errors = checks.ERROR.length;
  return (
    <section aria-labelledby="checks-title" className={cn(card, "flex flex-col gap-3 p-4 sm:p-5")} data-checks="">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="checks-title" className="mr-1 font-heading text-h3 font-semibold text-cl-charcoal">
          Checks
        </h2>
        {hasReport && (
          <span
            data-error-count=""
            className={cn(
              "rounded-badge border px-2.5 py-1 text-caption font-semibold",
              errors ? "border-danger-200 bg-danger-50 text-danger-800" : "border-cl-result-green-surface bg-cl-result-green-surface text-cl-result-green-text",
            )}
          >
            {errors} {errors === 1 ? "error" : "errors"}
          </span>
        )}
        {hasReport && (
          <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={filter === k}
                data-check-chip={k}
                onClick={() => {
                  setFilter(k);
                  setAll(false);
                }}
                className={cn(
                  "focus-ring inline-flex min-h-12 items-center rounded-badge border px-3 text-caption font-semibold transition-colors duration-120 ease-standard",
                  filter === k ? "border-cl-blue bg-cl-blue-tint text-cl-blue-text" : "border-cl-line bg-cl-white text-cl-charcoal hover:bg-cl-cloud",
                )}
              >
                {CHIP_LABEL[k]} · {checks[k].length}
              </button>
            ))}
          </div>
        )}
        <span className="ml-auto text-caption text-cl-slate" data-checked-at="">
          {checkedLabel}
        </span>
      </div>

      {!hasReport ? (
        <p className="text-body-sm text-cl-slate">The checks could not be loaded. Use Run checks.</p>
      ) : (
        <>
          {errors > 0 && (
            <ul aria-label="Errors" className="flex flex-col gap-2" data-check-errors="">
              {checks.ERROR.map((it) => (
                <CheckLine key={it.key} item={it} tone="error" onGo={onGo} />
              ))}
            </ul>
          )}
          {items.length === 0 ? (
            <p className="text-body-sm text-cl-slate">Nothing here.</p>
          ) : (
            <ul aria-label={CHIP_LABEL[filter]} className="flex flex-col divide-y divide-cl-line" data-check-list={filter}>
              {shown.map((it) => (
                <CheckLine key={it.key} item={it} tone="plain" onGo={onGo} />
              ))}
            </ul>
          )}
          {filter === "NO_LESSON" && caLinkedNames.length > 0 && (
            <p className="text-body-sm text-cl-slate" data-ca-linked="">
              Linked to Current Affairs (no lesson expected): {caLinkedNames.join(", ")}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {items.length > PAGE && (
              <button type="button" className={linkBtn} onClick={() => setAll((a) => !a)} data-show-more="">
                {all ? "Show fewer" : `Show ${items.length - PAGE} more`}
              </button>
            )}
            <Link href={coverageHref} className={cn(linkBtn, "ml-auto")}>
              Coverage matrix
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
