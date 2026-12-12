"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Rocket } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { CourseMenu } from "@/components/admin/coverage/course-menu";
import { CoverageTable } from "@/components/admin/coverage/coverage-table";
import { btnPrimary, btnSecondary, card } from "@/components/admin/exam-onboarding/exams-ui";
import { setCourseLaunchAction } from "@/app/(site)/admin/lessons/actions";
import { type CoverageExam, type CoverageView } from "@/lib/learning/coverage";
import { formatIst, groupBySection, missingHighYield, percentLabel, type CoverageSection } from "@/lib/learning/coverage-view";
import type { PickerExam } from "@/lib/admin/exam-picker-core";

/**
 * CA-7 coverage + launch, redesigned by ADMIN-UX-4 (approved design admin-coverage-v2, Design System v2, owner
 * 13 Dec 2026). The same server action and guards as before: setCourseLaunchAction (admin only; the service recomputes
 * the coverage snapshot; fn_exam_course_launch_set audits). What changed is the screen only:
 *   - header: exam picker (shared), status pill "Course live" / "Course paused" / "Not launched", ⋯ menu.
 *     Pausing lives ONLY in the ⋯ menu and ALWAYS goes through the pause confirm. When the course is not live the one
 *     primary is "Launch course" (its own short confirm). No primary pause button.
 *   - progress cards: English, Hindi, Syllabus — India time (IST), never UTC.
 *   - one table per syllabus section (pill tabs), Missing · Published · All + search, high yield first, 15 rows then
 *     "Show N more". The old "Build next" list and "All mapped nodes" table are gone (they listed the topics twice).
 * PAY-1 B3: a launch makes the course visible; which lessons are Free or Pro is set in "Free & Pro" (/admin/access).
 */
export function CoverageMatrix({
  exams,
  pickerExams,
  view,
  sections,
  lastLessonAt,
  loadError,
}: {
  exams: CoverageExam[];
  pickerExams: PickerExam[];
  view: CoverageView | null;
  /** null = the section read failed: one "All topics" table is shown instead */
  sections: CoverageSection[] | null;
  lastLessonAt: string | null;
  loadError: string | null;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState<null | "LIVE" | "PAUSED">(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const exam = view?.exam ?? null;
  const live = exam?.launch?.status === "LIVE";
  const c = view?.coverage;

  const apply = () =>
    start(async () => {
      setMessage(null);
      if (!view || !confirm) return;
      const r = await setCourseLaunchAction(view.exam.id, confirm);
      setConfirm(null);
      if (r.success) {
        setMessage({ kind: "ok", text: confirm === "PAUSED" ? `${view.exam.title}: the course is paused.` : `${view.exam.title}: the course is live.` });
        router.refresh();
      } else setMessage({ kind: "error", text: r.error });
    });

  const statusText = !exam?.launch ? "Not launched" : live ? "Course live" : "Course paused";
  const statusSince = exam?.launch ? formatIst(exam.launch.changedAt) : null;
  const tabs = c ? groupBySection(c.rows, sections ?? []) : [];
  const highYieldMissing = c ? missingHighYield(c.rows) : 0;
  const pickerList: PickerExam[] = pickerExams.length
    ? pickerExams
    : exams.map((e) => ({ id: e.id, title: e.title, isActive: true, categoryId: null, categoryName: null, categoryOrder: 0 }));

  return (
    <div className="flex w-full min-w-0 flex-col gap-5 pb-10" data-admin-coverage="" data-coverage-exam={exam?.id}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-h1 font-semibold text-cl-charcoal">Coverage &amp; launch</h1>
          <p className="mt-1 text-body-sm text-cl-slate">How much of each exam&apos;s syllabus has a published lesson, and whether students see its course.</p>
        </div>
        {exam && (
          <div className="flex min-w-0 flex-wrap items-end gap-2.5 lg:shrink-0 lg:flex-nowrap" data-coverage-header-actions="">
            {/* owner, 13 Dec 2026: the picker's Live / Draft tag is the EXAM's status — hidden on this page only (CSS, the shared
                picker is unchanged) so a paused course never shows "Live" beside "Course paused"; the pill is the course state */}
            <div className="min-w-0 max-w-full [&_[data-exam-tag]]:hidden" data-coverage-picker="">
              <ExamPicker exams={pickerList} selectedId={exam.id} action="/admin/coverage" />
            </div>
            <span
              className={cn(
                "mb-3 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-caption font-semibold",
                live ? "border-success-200 bg-success-50 text-success-800" : "border-cl-line bg-cl-cloud text-cl-slate",
              )}
              data-course-status={live ? "live" : exam.launch ? "paused" : "none"}
            >
              <span aria-hidden="true" className={cn("size-2 rounded-full", live ? "bg-success-700" : "bg-cl-slate")} />
              {statusText}
            </span>
            {view?.state === "OK" && !live && (
              <button type="button" className={btnPrimary} disabled={pending} onClick={() => setConfirm("LIVE")} data-course-launch="">
                <Rocket aria-hidden="true" className="size-4" />
                Launch course
              </button>
            )}
            <CourseMenu exam={exam} live={live} onPause={live ? () => setConfirm("PAUSED") : null} />
          </div>
        )}
      </div>
      {statusSince && (
        <p className="-mt-3 text-caption text-cl-slate" data-course-since="">
          {live ? "Live" : "Paused"} since {statusSince}
        </p>
      )}

      {loadError && (
        <p role="alert" className="rounded-control border border-danger-200 bg-danger-50 px-4 py-3 text-body-sm text-danger-800">
          {loadError}
        </p>
      )}
      {message && (
        <p
          role="status"
          className={cn(
            "rounded-control border px-4 py-3 text-body-sm",
            message.kind === "ok" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800",
          )}
        >
          {message.text}
        </p>
      )}

      {!view ? (
        <div className={cn(card, "p-6")} data-coverage-empty="">
          <h2 className="text-h3 font-semibold text-cl-charcoal">No exams yet</h2>
          <p className="mt-1 text-body-sm text-cl-slate">Add an exam and publish its syllabus first.</p>
        </div>
      ) : view.state === "NO_SYLLABUS" ? (
        <div className={cn(card, "p-6")} data-coverage-empty="">
          <h2 className="text-h3 font-semibold text-cl-charcoal">No published syllabus</h2>
          <p className="mt-1 text-body-sm text-cl-slate">{view.exam.title} has no published syllabus, so there is nothing to cover yet.</p>
          <Link href={`/admin/syllabus?exam=${view.exam.id}`} className={cn(btnSecondary, "mt-4")}>
            Open syllabus
          </Link>
        </div>
      ) : (
        c && (
          <>
            <div className="grid min-w-0 gap-3 md:grid-cols-[2fr_1fr_1fr]" data-coverage-progress="">
              <ProgressCard
                title="English lessons"
                done={c.en}
                total={c.total}
                percent={c.enPercent}
                lines={[
                  `${highYieldMissing} high-yield ${highYieldMissing === 1 ? "topic" : "topics"} still missing`,
                  lastLessonAt ? `last lesson published ${formatIst(lastLessonAt)}` : "no lesson published yet",
                ]}
                data="en"
              />
              <ProgressCard title="Hindi lessons" done={c.hi} total={c.total} percent={c.hiPercent} lines={[]} data="hi" />
              <div className={cn(card, "min-w-0 p-4")} data-progress="syllabus">
                <p className="text-body-sm text-cl-slate">Syllabus</p>
                <p className="mt-0.5 font-heading text-h2 font-light text-cl-charcoal">{view.cycleYear ? `${view.cycleYear} cycle` : "Exam-wide"}</p>
                <p className="mt-1 text-caption text-cl-slate">
                  Published · {c.total} mapped {c.total === 1 ? "topic" : "topics"}
                  {c.excludedInternal > 0 ? ` · ${c.excludedInternal} internal not counted` : ""}
                </p>
              </div>
            </div>

            <CoverageTable key={exam?.id} tabs={tabs} sectionsFailed={sections === null} />
          </>
        )
      )}

      {exam && (
        <Dialog
          open={confirm === "PAUSED"}
          onOpenChange={(o) => {
            if (!o && !pending) setConfirm(null);
          }}
          variant="sheet"
          title={`Pause the ${exam.title} course?`}
          description={`Students will no longer see the ${exam.title} course page or its path; its lessons stay readable on their own. Nothing is deleted.`}
        >
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end" data-pause-confirm="">
            <button type="button" className={btnSecondary} onClick={() => setConfirm(null)} disabled={pending}>
              Cancel
            </button>
            <button
              type="button"
              className={cn(btnSecondary, "border-danger-200 text-danger-700 hover:bg-danger-50")}
              onClick={apply}
              disabled={pending}
              aria-busy={pending}
              data-confirm-pause=""
            >
              {pending ? "Saving…" : "Pause course"}
            </button>
          </div>
        </Dialog>
      )}
      {exam && c && (
        <Dialog
          open={confirm === "LIVE"}
          onOpenChange={(o) => {
            if (!o && !pending) setConfirm(null);
          }}
          variant="sheet"
          title={`Launch the ${exam.title} course?`}
          description={`Students will see the ${exam.title} course page and its path. English lessons now: ${c.en} of ${c.total} (${percentLabel(c.enPercent)}).`}
        >
          <p className="text-body-sm text-cl-slate">
            Which lessons are Free or Pro is set in{" "}
            <Link href="/admin/access" className="focus-ring rounded-badge font-semibold text-cl-blue-text underline underline-offset-2">
              Free &amp; Pro
            </Link>
            .
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end" data-launch-confirm="">
            <button type="button" className={btnSecondary} onClick={() => setConfirm(null)} disabled={pending}>
              Cancel
            </button>
            <button type="button" className={btnPrimary} onClick={apply} disabled={pending} aria-busy={pending} data-confirm-launch="">
              {pending ? "Saving…" : "Launch course"}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function ProgressCard({ title, done, total, percent, lines, data }: { title: string; done: number; total: number; percent: number; lines: string[]; data: string }) {
  return (
    <div className={cn(card, "min-w-0 p-4")} data-progress={data}>
      <p className="text-body-sm text-cl-slate">{title}</p>
      <p className="mt-0.5 font-heading text-h2 font-light text-cl-charcoal">
        {done}{" "}
        <span className="font-sans text-body-sm font-normal text-cl-slate">
          of {total} {total === 1 ? "topic" : "topics"} · {percentLabel(percent)}
        </span>
      </p>
      <div
        role="progressbar"
        aria-label={`${title}: ${done} of ${total}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        className="mt-2 h-2 overflow-hidden rounded-full border border-cl-line bg-cl-cloud"
      >
        <span className="block h-full bg-cl-blue" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>
      {lines.length > 0 && <p className="mt-2 text-caption text-cl-slate">{lines.join(" · ")}</p>}
    </div>
  );
}
