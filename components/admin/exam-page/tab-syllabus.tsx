"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { CountTiles } from "@/components/admin/studio/studio-page";
import { btnPrimary } from "@/components/admin/exam-onboarding/exams-ui";
import { SYLLABUS_UNREADABLE, type ExamSyllabusNumbers } from "@/lib/admin/exam-page";
import type { ReadinessSyllabusState } from "@/services/exam-onboarding/exam-readiness.service";
import { TabCard, Unreadable } from "./parts";

/** GAP2-4b: a syllabus is written and published in the syllabus editor; this tab only shows where it stands. */
export function TabSyllabus({ examId, state, numbers, ai, onReload, checking }: { examId: string; state: ReadinessSyllabusState; numbers: ExamSyllabusNumbers; ai: ReactNode; onReload: () => void; checking: boolean }) {
  return (
    <TabCard title="Syllabus" description="Built in the syllabus editor: sections, units and topics." actions={ai}>
      {state === "UNAVAILABLE" && <Unreadable onReload={onReload} checking={checking}>{SYLLABUS_UNREADABLE}</Unreadable>}
      <CountTiles
        label="Syllabus in numbers"
        className="sm:grid-cols-3 lg:grid-cols-3"
        tiles={[
          { key: "published", label: "Published versions", value: numbers.publishedVersions },
          { key: "drafts", label: "Drafts", value: numbers.drafts },
          { key: "units", label: "Units linked to topics", value: numbers.unitsLinked },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Link href={`/admin/syllabus?exam=${examId}`} className={btnPrimary} data-open-syllabus="">
          Open the syllabus editor
        </Link>
        <p className="text-body-sm text-cl-slate">Publish a syllabus there; this exam then updates by itself.</p>
      </div>
    </TabCard>
  );
}
