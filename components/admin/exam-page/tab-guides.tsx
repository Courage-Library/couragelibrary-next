"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { CountTiles } from "@/components/admin/studio/studio-page";
import { btnSecondary, pillDraft, pillLive } from "@/components/admin/exam-onboarding/exams-ui";
import { chipLabel } from "@/lib/admin/status";
import { REQUIRED_GUIDES } from "@/lib/admin/exam-page";
import type { OnboardingKnowledgeModuleStatus } from "@/services/exam-onboarding/exam-onboarding.service";
import { TabCard } from "./parts";

interface Props {
  examId: string;
  cycleId: string | null;
  modules: OnboardingKnowledgeModuleStatus[] | null;
  sourcesVerified: number | null;
  ai: ReactNode;
}

export function TabGuides({ examId, cycleId, modules, sourcesVerified, ai }: Props) {
  const list = modules ?? [];
  const published = list.filter((m) => m.status === "PUBLISHED").length;
  const required = list.filter((m) => REQUIRED_GUIDES.includes(m.moduleKey));
  const done = required.filter((m) => m.status === "PUBLISHED").length;
  const allDone = required.length > 0 && done === required.length;
  return (
    <TabCard
      title="Guides"
      description={`The ${list.length ? `${list.length} ` : ""}exam guides students read (overview, eligibility, pattern, dates…).`}
      actions={
        <>
          {ai}
          <Link href={`/admin/knowledge?examId=${examId}${cycleId ? `&cycleId=${cycleId}` : ""}`} target="_blank" className={btnSecondary} data-open-knowledge="">
            Open Knowledge <span aria-hidden="true">↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </Link>
        </>
      }
    >
      <CountTiles
        label="Guides in numbers"
        className="sm:grid-cols-3 lg:grid-cols-3"
        tiles={[
          { key: "published", label: "Published", value: modules ? `${published} / ${list.length}` : null },
          { key: "required", label: allDone ? "Required guides — all done" : "Required guides published", value: modules ? (allDone ? done : `${done} / ${required.length}`) : null },
          { key: "sources", label: "Sources verified", value: sourcesVerified },
        ]}
      />
      {list.length > 0 && (
        <details data-all-guides="">
          <summary className="focus-ring min-h-12 cursor-pointer rounded-badge py-3 text-body-sm text-cl-slate">Show all {list.length} guides</summary>
          <ul className="flex flex-col gap-2">
            {list.map((m) => (
              <li key={m.moduleKey} className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-cl-line px-4 py-2">
                <Link href={m.studioUrl} className="focus-ring inline-flex min-h-12 min-w-0 items-center rounded-badge text-body-sm font-semibold text-cl-charcoal underline-offset-2 hover:underline">
                  {m.displayName}
                </Link>
                <span className="flex items-center gap-2">
                  {REQUIRED_GUIDES.includes(m.moduleKey) && <span className="text-caption text-cl-slate">Required</span>}
                  <span className={m.status === "PUBLISHED" ? pillLive : pillDraft}>{chipLabel(m.status)}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </TabCard>
  );
}
