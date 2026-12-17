"use client";

import React, { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Pencil, Plus } from "lucide-react";
import { createScheduleAction, updateScheduleAction } from "@/app/(site)/admin/actions";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { btnPrimary, btnSecondary, field, pillDraft, pillLive } from "@/components/admin/exam-onboarding/exams-ui";
import { cn } from "@/components/ui/cn";
import { cycleFacts, cycleTimeline, datesIncomplete, dayOf, splitCycles, studentCycle, type CycleRow } from "@/lib/admin/cycles-view";
import { NOTICE_URL_MAX, POSTS_MAX } from "@/lib/admin/cycle-input";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";
import { AiFieldMark, AiNotes, CycleAiFill, type AiFillResult, type AiMark } from "@/components/admin/cycles/cycle-ai-fill";
import type { CycleAiExam } from "@/lib/admin/cycle-ai-sources";

/**
 * ADMIN-UX-5 (approved mockup section 2): Exams › Cycles — recruitment cycles only (the 7-day daily program moved to
 * Tests › Test programs). The shared exam picker (decision 137; same URL as before: ?category=<exam slug>) and "Add
 * cycle"; each cycle is a card with a timeline of the EXISTING date fields and the "Students see: …" line; Add and Edit
 * open a side panel with the existing form (same fields, same actions: createScheduleAction / updateScheduleAction);
 * past cycles are folded. The Edit panel now also carries the exam window dates — the action always wrote them, and
 * the old edit form left them out, so saving it cleared them.
 */
export interface CyclesExam {
  id: string;
  title: string;
  slug: string;
  isActive: boolean;
}

// ADMIN-DATA-1: exactly the values the database accepts (exam_cycles_status_check). "Scheduled" / "Cancelled" were
// refused by the database, and an "upcoming" cycle opened in Edit fell back to "Active" and was saved as Active.
const STATUS_OPTIONS: Array<[string, string]> = [
  ["upcoming", "Upcoming"],
  ["active", "Active"],
  ["completed", "Completed"],
  ["archived", "Archived"],
];

export function RecruitmentCycles({
  exam,
  pickerExams,
  cycles,
  studentsSee,
  todayIst,
  aiExams = {},
}: {
  exam: CyclesExam | null;
  pickerExams: PickerExam[];
  cycles: CycleRow[];
  /** cycle id → "Students see" text, computed on the server (lib/admin/cycles-students.ts) */
  studentsSee: Record<string, string>;
  todayIst: string;
  /** CYCLE-AI-PREFILL: exam id → the prompt facts and official websites (lib/admin/cycle-ai-exams.ts) */
  aiExams?: Record<string, CycleAiExam>;
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<null | { mode: "add" } | { mode: "edit"; cycle: CycleRow }>(null);
  // CYCLE-AI-PREFILL: the AI marks live only while the panel is open (cleared on open, gone after save / close)
  const formRef = useRef<HTMLFormElement>(null);
  const [marks, setMarks] = useState<Record<string, AiMark>>({});
  const [aiNotes, setAiNotes] = useState<string | null>(null);
  const [tentative, setTentative] = useState(false);
  const [tentativeByAi, setTentativeByAi] = useState(false);
  const openPanel = (p: { mode: "add" } | { mode: "edit"; cycle: CycleRow }) => {
    setMarks({});
    setAiNotes(null);
    setTentativeByAi(false);
    setTentative(p.mode === "edit" ? p.cycle.datesTentative === true : false);
    setPanel(p);
  };
  const onAiFilled = (r: AiFillResult) => {
    setMarks(r.marks);
    setAiNotes(r.notes);
    if (r.tentative) {
      setTentative(true);
      setTentativeByAi(true);
    }
  };
  // an edited field loses its AI mark
  const clearMark = (e: React.FormEvent<HTMLFormElement>) => {
    const name = (e.target as HTMLInputElement).name;
    if (name && marks[name])
      setMarks((m) => {
        const next = { ...m };
        delete next[name];
        return next;
      });
  };
  const [createState, createAction, creating] = useActionState(createScheduleAction, null);
  const [editState, editAction, editing] = useActionState(updateScheduleAction, null);
  const [notice, setNotice] = useState<string | null>(null);

  const { current, past } = useMemo(() => splitCycles(cycles, todayIst), [cycles, todayIst]);
  const shown = useMemo(() => studentCycle(cycles), [cycles]);

  useEffect(() => {
    const s = createState ?? null;
    if (s && !s.error && s.message) {
      setPanel(null);
      setNotice(s.message);
      router.refresh();
    }
  }, [createState, router]);
  useEffect(() => {
    const s = editState ?? null;
    if (s && !s.error && s.message) {
      setPanel(null);
      setNotice(s.message);
      router.refresh();
    }
  }, [editState, router]);

  // the same URL as before (?category=<exam slug>)
  const chooseExam = (slug: string) => router.push(`/admin/exams/cycles?category=${slug}`);

  const busy = creating || editing;
  const panelError = panel?.mode === "add" ? createState?.error && actionErrorMessage(createState) : panel?.mode === "edit" ? editState?.error && actionErrorMessage(editState) : null;

  return (
    <section aria-labelledby="cycles-title" className="space-y-4" data-cycles-page="">
      {/* ADMIN-UX-5 (decision 137): the shared exam picker — the same handler and URL (?category=<exam slug>) */}
      <StudioPageHeader
        id="cycles-title"
        title="Recruitment cycles"
        description="Notification, application and exam dates students see on each exam page."
        picker={
          <div data-cycles-header-picker="">
            <ExamPicker exams={pickerExams} valueKey="slug" selectedId={exam?.slug ?? ""} onChange={chooseExam} />
          </div>
        }
        primary={
          <button type="button" className={btnPrimary} onClick={() => openPanel({ mode: "add" })} data-cycle-add="">
            <Plus aria-hidden="true" className="size-4" /> Add cycle
          </button>
        }
      />

      {notice && (
        <p role="status" className="rounded-card border border-success-200 bg-success-50 px-4 py-3 text-[14px] text-success-800" data-cycle-notice="">
          {notice}
        </p>
      )}

      {!exam ? (
        <p className="rounded-card border border-line bg-white px-4 py-6 text-[14px] text-fg-secondary">Choose an exam to see its cycles.</p>
      ) : current.length === 0 && past.length === 0 ? (
        <p className="rounded-card border border-line bg-white px-4 py-6 text-[14px] text-fg-secondary" data-cycles-empty="">
          {exam.title} has no recruitment cycle yet. Use Add cycle.
        </p>
      ) : (
        <>
          {current.length === 0 && <p className="text-[14px] text-fg-secondary">No current cycle. Past cycles are below.</p>}
          <ul className="space-y-3" aria-label={`Cycles of ${exam.title}`}>
            {current.map((c) => (
              <li key={c.id}>
                <CycleCard exam={exam} cycle={c} see={studentsSee[c.id] ?? ""} todayIst={todayIst} isShown={shown?.id === c.id} onEdit={() => openPanel({ mode: "edit", cycle: c })} />
              </li>
            ))}
          </ul>
          {past.length > 0 && (
            <details className="group rounded-card border border-line bg-white" data-cycles-past="">
              <summary className="focus-ring flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-card px-4 text-[14px]">
                <span>
                  <span className="font-semibold text-fg">Past cycles</span>{" "}
                  <span className="text-fg-secondary">· {past.map((c) => `${exam.title} ${c.cycleYear}`).join(", ")}</span>
                </span>
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-fg-secondary transition-transform group-open:rotate-180" />
              </summary>
              <ul className="space-y-3 border-t border-line p-3">
                {past.map((c) => (
                  <li key={c.id}>
                    <CycleCard exam={exam} cycle={c} see={studentsSee[c.id] ?? ""} todayIst={todayIst} isShown={shown?.id === c.id} onEdit={() => openPanel({ mode: "edit", cycle: c })} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {panel && (
        <StudioDrawer
          open
          onClose={() => setPanel(null)}
          title={panel.mode === "add" ? "Add cycle" : `Edit ${exam?.title ?? "cycle"} ${panel.cycle.cycleYear}`}
          subtitle="The dates students see on the exam page. Leave a date empty when it is not announced."
          footer={
            <>
              <button type="button" className={btnSecondary} onClick={() => setPanel(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" form="cycle-form" className={btnPrimary} disabled={busy} data-cycle-save="">
                {busy ? "Saving…" : panel.mode === "add" ? "Add cycle" : "Save changes"}
              </button>
            </>
          }
        >
          <form ref={formRef} id="cycle-form" action={panel.mode === "add" ? createAction : editAction} onInput={clearMark} className="grid gap-4" data-cycle-form={panel.mode}>
            {panel.mode === "edit" && <input type="hidden" name="id" value={panel.cycle.id} />}
            {panel.mode === "add" ? (
              // ADMIN-UX-5 (decision 137): the shared exam picker — the same field (categoryId = the exam id) for createScheduleAction
              <div data-cycle-form-picker="">
                <ExamPicker exams={pickerExams} name="categoryId" selectedId={exam?.id ?? pickerExams[0]?.id ?? ""} />
              </div>
            ) : (
              <p className="text-[14px] text-fg-secondary">
                Exam: <span className="font-semibold text-fg">{exam?.title}</span>
              </p>
            )}
            <CycleAiFill
              formRef={formRef}
              fixedExamId={panel.mode === "edit" ? (exam?.id ?? null) : null}
              aiExams={aiExams}
              todayIst={todayIst}
              saved={panel.mode === "edit" ? panel.cycle : null}
              onFilled={onAiFilled}
            />
            <CycleFields
              cycle={panel.mode === "edit" ? panel.cycle : null}
              marks={marks}
              tentative={tentative}
              tentativeByAi={tentativeByAi}
              onTentative={(v) => {
                setTentative(v);
                setTentativeByAi(false);
              }}
            />
            <AiNotes notes={aiNotes} />
            {panelError && (
              <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-3 py-2 text-[14px] text-danger-800" data-cycle-error="">
                {panelError}
              </p>
            )}
          </form>
        </StudioDrawer>
      )}
    </section>
  );
}

function CycleCard({ exam, cycle, see, todayIst, isShown, onEdit }: { exam: CyclesExam; cycle: CycleRow; see: string; todayIst: string; isShown: boolean; onEdit: () => void }) {
  const steps = cycleTimeline(cycle, todayIst);
  const facts = cycleFacts(cycle);
  const status = String(cycle.status || "").toLowerCase();
  return (
    <article className="rounded-card border border-line bg-white p-4 sm:p-5" data-cycle={cycle.id} data-cycle-year={cycle.cycleYear}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[17px] font-semibold text-fg">
            {exam.title} {cycle.cycleYear}
          </h3>
          {isShown && exam.isActive ? <span className={pillLive}>Current cycle</span> : null}
          <span className={pillDraft} data-cycle-status={status}>
            {status ? status[0].toUpperCase() + status.slice(1) : "No status"}
          </span>
          {datesIncomplete(cycle) && <span className={pillDraft}>Dates incomplete</span>}
          {cycle.datesTentative && (
            <span className={pillDraft} data-cycle-tentative-pill="">
              Tentative dates
            </span>
          )}
        </div>
        <button type="button" className={btnSecondary} onClick={onEdit} aria-label={`Edit ${exam.title} ${cycle.cycleYear}`} data-cycle-edit="">
          <Pencil aria-hidden="true" className="size-4" /> Edit
        </button>
      </div>
      <ol className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Dates" data-cycle-timeline="">
        {steps.map((s) => (
          <li key={s.key} className="flex items-start gap-2" data-step={s.key} data-done={s.done || undefined}>
            <span aria-hidden="true" className={cn("mt-1 size-3.5 shrink-0 rounded-full border-2", s.done ? "border-primary-700 bg-primary-700" : "border-line bg-white")} />
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold text-fg">{s.label}</span>
              <span className={cn("block text-[13px]", s.date ? "text-fg-secondary" : "text-ink-500")}>{s.date ?? "Not set"}</span>
              <span className="sr-only">{s.done ? " (done)" : ""}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-3 flex flex-wrap items-center gap-x-2 text-[14px] text-fg" data-cycle-facts="">
        <span>
          <span className="text-fg-secondary">Number of posts: </span>
          <span className={facts.posts === "Not set" ? "text-ink-500" : "font-semibold"} data-cycle-posts="">
            {facts.posts}
          </span>
        </span>
        {facts.noticeHref && (
          <>
            <span aria-hidden="true" className="text-fg-secondary">
              ·
            </span>
            <a href={facts.noticeHref} target="_blank" rel="noopener noreferrer" className="focus-ring inline-flex min-h-12 items-center rounded-badge font-semibold text-link underline-offset-2 hover:underline" data-cycle-notice-link="">
              Official notice <span aria-hidden="true">&nbsp;↗</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </>
        )}
      </p>
      <p className="mt-3 border-t border-line pt-3 text-[14px] text-fg" data-students-see="">
        <span className="text-fg-secondary">Students see: </span>
        {see}
      </p>
    </article>
  );
}

/**
 * The cycle form fields (createScheduleAction / updateScheduleAction read exactly these names — lib/admin/cycle-input.ts
 * CYCLE_FIELDS). ADMIN-DATA-1 adds admit card, result, official notice link and number of posts; the server repeats
 * every rule (the browser checks here are only a help).
 */
function CycleFields({
  cycle,
  marks = {},
  tentative = false,
  tentativeByAi = false,
  onTentative,
}: {
  cycle: CycleRow | null;
  /** CYCLE-AI-PREFILL: input name → where its AI value came from */
  marks?: Record<string, AiMark>;
  tentative?: boolean;
  tentativeByAi?: boolean;
  onTentative?: (v: boolean) => void;
}) {
  const d = (v: string | null) => dayOf(v) ?? "";
  const ctl = cn(field, "w-full text-[14px]");
  const lbl = "text-[13px] font-semibold text-fg";
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label className={lbl}>
          Recruitment year
          <input name="cycleYear" type="number" min={2000} max={2100} defaultValue={cycle?.cycleYear ?? new Date().getFullYear()} className={cn(ctl, "mt-1")} required />
        </label>
        <label className={lbl}>
          Status
          <select name="status" defaultValue={cycle?.status ?? "active"} className={cn(ctl, "mt-1")}>
            {STATUS_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={lbl}>
        Notification date
        <input name="notificationDate" type="date" defaultValue={d(cycle?.notificationDate ?? null)} className={cn(ctl, "mt-1")} />
          <AiFieldMark mark={marks.notificationDate} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={lbl}>
          Apply opens
          <input name="applicationStartDate" type="date" defaultValue={d(cycle?.applicationStartDate ?? null)} className={cn(ctl, "mt-1")} />
          <AiFieldMark mark={marks.applicationStartDate} />
        </label>
        <label className={lbl}>
          Apply closes
          <input name="applicationEndDate" type="date" defaultValue={d(cycle?.applicationEndDate ?? null)} className={cn(ctl, "mt-1")} />
          <AiFieldMark mark={marks.applicationEndDate} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={lbl}>
          Exam window starts
          <input name="examWindowStart" type="date" defaultValue={d(cycle?.examWindowStart ?? null)} className={cn(ctl, "mt-1")} />
          <AiFieldMark mark={marks.examWindowStart} />
        </label>
        <label className={lbl}>
          Exam window ends
          <input name="examWindowEnd" type="date" defaultValue={d(cycle?.examWindowEnd ?? null)} className={cn(ctl, "mt-1")} />
          <AiFieldMark mark={marks.examWindowEnd} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3" data-cycle-new-dates="">
        <label className={lbl}>
          Admit card date
          <input name="admitCardDate" type="date" defaultValue={d(cycle?.admitCardDate ?? null)} className={cn(ctl, "mt-1")} />
          <AiFieldMark mark={marks.admitCardDate} />
        </label>
        <label className={lbl}>
          Result date
          <input name="resultDate" type="date" defaultValue={d(cycle?.resultDate ?? null)} className={cn(ctl, "mt-1")} />
          <AiFieldMark mark={marks.resultDate} />
        </label>
      </div>
      <label className={lbl}>
        Official notice link
        <input
          name="officialNoticeUrl"
          type="url"
          inputMode="url"
          maxLength={NOTICE_URL_MAX}
          pattern="https://.+"
          placeholder="https://"
          defaultValue={cycle?.officialNoticeUrl ?? ""}
          className={cn(ctl, "mt-1")}
          aria-describedby="cycle-notice-hint"
        />
        <span id="cycle-notice-hint" className="mt-1 block text-[12px] font-normal text-fg-secondary">
          Must start with https://
        </span>
        <AiFieldMark mark={marks.officialNoticeUrl} />
      </label>
      <label className={lbl}>
        Number of posts
        <input
          name="totalVacancies"
          type="number"
          inputMode="numeric"
          min={0}
          max={POSTS_MAX}
          step={1}
          defaultValue={cycle?.totalVacancies ?? ""}
          className={cn(ctl, "mt-1 w-40")}
        />
        <AiFieldMark mark={marks.totalVacancies} />
      </label>
      {/* CYCLE-AI-PREFILL (176): always sent ("true" / "false"); the box only drives the hidden field */}
      <div className="text-[13px]" data-cycle-tentative="">
        <input type="hidden" name="datesTentative" value={tentative ? "true" : "false"} />
        <label className="flex min-h-12 items-center gap-2 font-semibold text-fg">
          <input type="checkbox" checked={tentative} onChange={(e) => onTentative?.(e.target.checked)} className="size-4" data-cycle-tentative-box="" />
          Tentative dates
        </label>
        <span className="block text-[12px] text-fg-secondary">Students see “Tentative dates” on the exam page.</span>
        {tentativeByAi && (
          <span className="mt-1 block text-[12px] text-fg-secondary" data-ai-mark="tentative">
            <span className="font-semibold text-primary-700">AI</span> · ticked because a filled date is tentative
          </span>
        )}
      </div>
      <p className="text-[13px] text-fg-secondary">Dates are India dates (IST). The admit card comes on or before the exam start; the result on or after the exam end.</p>
    </>
  );
}
