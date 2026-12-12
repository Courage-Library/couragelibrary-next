"use client";

import React, { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Rocket } from "lucide-react";
import {
  deactivateDailyMockProgramAction,
  saveDailyMockProgramAction,
  toggleDailyMockDayAction,
  updateDailyMockProgramAction,
} from "@/app/(site)/admin/actions";
import type { AdminCategoryDailyProgramData, DailyMockDayConfig } from "@/services/admin.service";
import { actionErrorMessage } from "@/lib/actions/action-result";
import { getIstCurrentDateTime, getIstTomorrowDateStr, validateFutureLaunchDateTime } from "@/lib/utils";
import { dateLabel } from "@/lib/admin/cycles-view";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { Dialog } from "@/components/ui/dialog";
import { btnIcon, btnPrimary, btnSecondary, field, pillDraft, pillLive } from "@/components/admin/exam-onboarding/exams-ui";
import { cn } from "@/components/ui/cn";

/**
 * ADMIN-UX-5 (approved mockup section 3): Tests › Test programs › Daily program — the 7-day daily mock program, moved
 * here from Exams › Cycles. SAME server actions, guards and data as before: saveDailyMockProgramAction (launch),
 * updateDailyMockProgramAction (changes to a launched program), toggleDailyMockDayAction (a day on / off once its
 * template exists), deactivateDailyMockProgramAction (typed DEACTIVATE) — all guardAdminAction({ allowStaff: true }) —
 * and AdminService.getAdminDailyMockProgram on the page. The form fields are the ones the actions read (categoryId,
 * launchDate, launchTime, defaultLanguage, daysJson, confirmationText).
 *
 * One program-level status (Not launched / Live / Stopped); a day is only On or Off — never "Live" on its own while the
 * program is not launched. Editing a day opens a side panel. "Launch program…" ALWAYS opens the confirm first; the launch
 * action is called only from that confirm. Times are India time (IST). English only (decision #35).
 */
type ProgramStatus = "not_launched" | "live" | "stopped";

const FORMAT: Record<DailyMockDayConfig["testType"], string> = { daily_sectional: "Sectional", mixed: "Mixed", full_mock: "Full mock" };

export function DailyProgram({ data, pickerExams }: { data: AdminCategoryDailyProgramData; pickerExams: PickerExam[] }) {
  const router = useRouter();
  const program = data.program;
  const patterns = data.availablePatterns;
  const examId = program.categoryId;
  const examTitle = program.categoryName;

  const launched = Boolean(program.isLaunched && program.status !== "NOT_LAUNCHED");
  const status: ProgramStatus = !launched ? "not_launched" : program.status === "DEACTIVATED" ? "stopped" : "live";

  const { istDateStr: todayIst } = useMemo(() => getIstCurrentDateTime(), []);
  const [launchDate, setLaunchDate] = useState(() => program.launchDate || getIstTomorrowDateStr());
  const [launchTime, setLaunchTime] = useState(() => program.launchTime || "09:00");
  const defaultLanguage = "english"; // decision #35: English only
  const [days, setDays] = useState<DailyMockDayConfig[]>(program.days || []);

  const [dayPanel, setDayPanel] = useState<{ day: DailyMockDayConfig["dayOfWeek"]; before: DailyMockDayConfig[] } | null>(null);
  const [startPanel, setStartPanel] = useState<{ date: string; time: string } | null>(null);
  const [confirmLaunch, setConfirmLaunch] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopText, setStopText] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [launchState, launchAction, launching] = useActionState(saveDailyMockProgramAction, null);
  const [updateState, updateAction, updating] = useActionState(updateDailyMockProgramAction, null);
  const [stopState, stopAction, stopping] = useActionState(deactivateDailyMockProgramAction, null);
  const [toggling, startToggle] = useTransition();

  // the server's program after a refresh / another exam
  useEffect(() => {
    setLaunchDate(program.launchDate || getIstTomorrowDateStr());
    setLaunchTime(program.launchTime || "09:00");
    setDays(program.days || []);
  }, [program]);

  useEffect(() => {
    if (!launchState) return;
    if (launchState.error) setMessage({ kind: "error", text: actionErrorMessage(launchState) });
    else if (launchState.message) {
      setConfirmLaunch(false);
      setMessage({ kind: "ok", text: launchState.message });
      router.refresh();
    }
  }, [launchState, router]);
  useEffect(() => {
    if (!updateState) return;
    if (updateState.error) setMessage({ kind: "error", text: actionErrorMessage(updateState) });
    else if (updateState.message) {
      setDayPanel(null);
      setStartPanel(null);
      setMessage({ kind: "ok", text: updateState.message });
      router.refresh();
    }
  }, [updateState, router]);
  useEffect(() => {
    if (!stopState) return;
    if (stopState.error) setMessage({ kind: "error", text: actionErrorMessage(stopState) });
    else if (stopState.message) {
      setConfirmStop(false);
      setStopText("");
      setMessage({ kind: "ok", text: stopState.message });
      router.refresh();
    }
  }, [stopState, router]);

  const launchValidation = useMemo(() => validateFutureLaunchDateTime(launchDate, launchTime), [launchDate, launchTime]);
  const activeDays = days.filter((d) => d.isActive);
  const weeklyQuestions = activeDays.reduce((a, d) => a + d.questionCount, 0);
  const startsLabel = `${dateLabel(launchDate) ?? launchDate}, ${launchTime} IST`;

  // ---- the same day-editing rules as before (pattern → its first section; section → its counts; mixed sections)
  const updateDay = <K extends keyof DailyMockDayConfig>(dow: DailyMockDayConfig["dayOfWeek"], key: K, value: DailyMockDayConfig[K]) =>
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayOfWeek !== dow) return d;
        const u = { ...d, [key]: value };
        if (key === "patternId") {
          const p = patterns.find((x) => x.id === value);
          if (p) {
            u.patternName = p.name;
            if (p.sections.length > 0) {
              u.activeSectionId = p.sections[0].id;
              u.activeSectionName = p.sections[0].name;
              u.questionCount = p.sections[0].questionCount;
              u.totalMarks = p.sections[0].questionCount * p.sections[0].marksPerQuestion;
              u.negativeMark = p.sections[0].negativeMark;
            } else {
              u.questionCount = p.totalQuestions;
              u.durationMinutes = p.durationMinutes;
              u.totalMarks = p.totalMarks;
              u.negativeMark = p.negativeMarkValue;
            }
          }
        }
        if (key === "activeSectionId") {
          const s = patterns.find((x) => x.id === u.patternId)?.sections.find((x) => x.id === value);
          if (s) {
            u.activeSectionName = s.name;
            u.activeSectionIds = [s.id];
            u.activeSectionNames = [s.name];
            u.questionCount = s.questionCount;
            u.totalMarks = s.questionCount * s.marksPerQuestion;
            u.negativeMark = s.negativeMark;
          }
        }
        return u;
      }),
    );
  const toggleMixedSection = (dow: DailyMockDayConfig["dayOfWeek"], sectionId: string) =>
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayOfWeek !== dow) return d;
        const sections = patterns.find((p) => p.id === d.patternId)?.sections || [];
        const ids = d.activeSectionIds || (d.activeSectionId ? [d.activeSectionId] : []);
        const next = ids.includes(sectionId) ? ids.filter((i) => i !== sectionId) : [...ids, sectionId];
        const chosen = sections.filter((s) => next.includes(s.id));
        const names = chosen.map((s) => s.name);
        const q = chosen.reduce((a, s) => a + s.questionCount, 0);
        const m = chosen.reduce((a, s) => a + s.questionCount * s.marksPerQuestion, 0);
        return { ...d, activeSectionIds: next, activeSectionNames: names, activeSectionId: next[0] || null, activeSectionName: names.join(" + ") || "Mixed Subjects", questionCount: q > 0 ? q : d.questionCount, totalMarks: m > 0 ? m : d.totalMarks };
      }),
    );
  // a day on / off: local, and on the server once its template exists (the same action as before)
  const toggleDay = (d: DailyMockDayConfig) => {
    updateDay(d.dayOfWeek, "isActive", !d.isActive);
    if (d.templateId) startToggle(async () => void (await toggleDailyMockDayAction(d.templateId!, d.isActive)));
  };

  const sectionChips = (d: DailyMockDayConfig): string[] => {
    const all = patterns.find((p) => p.id === d.patternId)?.sections || [];
    if (d.testType === "full_mock") return [`All ${all.length || ""} sections`.replace("  ", " ")];
    if (d.testType === "mixed") return d.activeSectionNames?.length ? d.activeSectionNames : [d.activeSectionName || "Mixed"];
    return [d.activeSectionName || "Choose a section"];
  };

  const programFields = (list: DailyMockDayConfig[], date: string, time: string) => (
    <>
      <input type="hidden" name="categoryId" value={examId} />
      <input type="hidden" name="launchDate" value={date} />
      <input type="hidden" name="launchTime" value={time} />
      <input type="hidden" name="defaultLanguage" value={defaultLanguage} />
      <input type="hidden" name="daysJson" value={JSON.stringify(list)} />
    </>
  );

  const editing = dayPanel ? days.find((d) => d.dayOfWeek === dayPanel.day) ?? null : null;
  const closeDay = (keep: boolean) => {
    if (!keep && dayPanel) setDays(dayPanel.before);
    setDayPanel(null);
  };

  return (
    <section aria-labelledby="daily-program-title" className="space-y-4" data-daily-program="" data-program-status={status}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="daily-program-title" className="text-[20px] font-semibold text-fg">
              Daily program
            </h2>
            <span className={status === "live" ? pillLive : pillDraft} data-program-pill={status}>
              {status === "not_launched" ? "Not launched" : status === "stopped" ? "Stopped" : activeDays.length < 7 ? `Live · ${activeDays.length} of 7 days` : "Live"}
            </span>
          </div>
          <p className="mt-1 text-[14px] text-fg-secondary">One free mock a day, open 5:00 AM to 11:59 PM IST, one attempt each.</p>
        </div>
        {/* ADMIN-UX-5 (decision 137): the shared exam picker; its Live / Draft tag is hidden here (the program has its own status) */}
        <div data-programs-picker="">
          <ExamPicker exams={pickerExams} selectedId={examId} action="/admin/mock-tests/programs" param="exam" hideTag />
        </div>
      </div>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={cn("rounded-card border px-4 py-3 text-[14px]", message.kind === "ok" ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800")} data-program-message={message.kind}>
          {message.text}
        </p>
      )}

      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-program-summary="">
        {[
          ["Active days", `${activeDays.length} of 7`],
          ["Questions a week", String(weeklyQuestions)],
          [launched ? "Started" : "Starts", startsLabel],
          ["Medium", "English"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-card bg-ink-50 px-3.5 py-3">
            <dt className="text-[12px] text-fg-secondary">{k}</dt>
            <dd className="text-[16px] font-semibold text-fg">{v}</dd>
          </div>
        ))}
      </dl>

      <table className="w-full text-[14px]" data-program-table="">
        <caption className="sr-only">The 7 days of the {examTitle} daily program</caption>
        <thead className="hidden md:table-header-group">
          <tr className="border-b border-line text-left text-[12px] font-semibold text-fg-secondary">
            <th scope="col" className="px-3 py-2">Day</th>
            <th scope="col" className="px-3 py-2">Format</th>
            <th scope="col" className="px-3 py-2">Sections</th>
            <th scope="col" className="px-3 py-2">Q · min · marks</th>
            <th scope="col" className="px-3 py-2">On / Off</th>
            <th scope="col" className="px-3 py-2"><span className="sr-only">Edit</span></th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.dayOfWeek} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 md:table-row" data-day={d.dayOfWeek}>
              <th scope="row" className="w-12 text-left font-semibold text-fg md:px-3 md:py-2">{d.dayLabel.slice(0, 3)}</th>
              <td className="text-fg md:px-3 md:py-2">{FORMAT[d.testType]}</td>
              <td className="order-last w-full md:order-none md:w-auto md:px-3 md:py-2">
                <span className="flex flex-wrap gap-1">
                  {sectionChips(d).map((s) => (
                    <span key={s} className="rounded-badge border border-line px-2 py-0.5 text-[12px] text-fg">
                      {s}
                    </span>
                  ))}
                </span>
              </td>
              <td className="order-last w-full text-fg-secondary md:order-none md:w-auto md:px-3 md:py-2">
                {d.questionCount} Q · {d.durationMinutes} min · {d.totalMarks} marks
              </td>
              <td className="ml-auto md:ml-0 md:px-3 md:py-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={d.isActive}
                  aria-label={`${d.dayLabel}: ${d.isActive ? "on" : "off"}`}
                  disabled={toggling}
                  onClick={() => toggleDay(d)}
                  className={cn("focus-ring inline-flex min-h-12 min-w-16 items-center justify-center rounded-control border px-3 text-[13px] font-semibold", d.isActive ? "border-cl-line bg-cl-white text-fg" : "border-cl-line bg-ink-50 text-fg-secondary")}
                  data-day-toggle={d.isActive ? "on" : "off"}
                >
                  {d.isActive ? "On" : "Off"}
                </button>
              </td>
              <td className="md:px-3 md:py-2">
                <button type="button" className={btnIcon} aria-label={`Edit ${d.dayLabel}`} onClick={() => setDayPanel({ day: d.dayOfWeek, before: days })} data-day-edit={d.dayOfWeek}>
                  <Pencil aria-hidden="true" className="size-4" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {days.length === 0 && <p className="text-[14px] text-fg-secondary">This exam has no active pattern yet, so there is no program to set up.</p>}

      <div className="flex flex-wrap items-center justify-end gap-2" data-program-actions="">
        {status === "live" && (
          <button type="button" className={cn(btnSecondary, "text-danger-700")} onClick={() => (setStopText(""), setConfirmStop(true))} data-program-stop="">
            Stop program…
          </button>
        )}
        <button type="button" className={btnSecondary} onClick={() => setStartPanel({ date: launchDate, time: launchTime })} data-program-start-edit="">
          Edit start and medium
        </button>
        {!launched && (
          // the ONLY way to launch: this opens the confirm; the launch action is called from the confirm's form
          <button type="button" className={btnPrimary} onClick={() => setConfirmLaunch(true)} disabled={launching || days.length === 0} data-program-launch="">
            <Rocket aria-hidden="true" className="size-4" /> Launch program…
          </button>
        )}
      </div>
      <p className="text-[13px] text-fg-secondary">{launched ? "Changes to a launched program are saved for the whole week." : "Day changes are kept here and saved when you launch the program."}</p>

      {/* ---- day side panel */}
      {editing && dayPanel && (
        <StudioDrawer
          open
          onClose={() => closeDay(false)}
          title={`Edit ${editing.dayLabel}`}
          subtitle={launched ? "Saved for the whole week of the launched program." : "Kept here until you launch the program."}
          footer={
            <>
              <button type="button" className={btnSecondary} onClick={() => closeDay(false)} disabled={updating}>
                Cancel
              </button>
              {launched ? (
                <form action={updateAction}>
                  {programFields(days, launchDate, launchTime)}
                  <button type="submit" className={btnPrimary} disabled={updating} data-day-save="">
                    {updating ? "Saving…" : "Save changes"}
                  </button>
                </form>
              ) : (
                <button type="button" className={btnPrimary} onClick={() => closeDay(true)} data-day-done="">
                  Done
                </button>
              )}
            </>
          }
        >
          <DayFields day={editing} patterns={patterns} onChange={updateDay} onToggleSection={toggleMixedSection} />
        </StudioDrawer>
      )}

      {/* ---- start and medium side panel */}
      {startPanel && (
        <StudioDrawer
          open
          onClose={() => setStartPanel(null)}
          title="Start and medium"
          subtitle="India time (IST). The program opens each day from 5:00 AM to 11:59 PM."
          footer={
            <>
              <button type="button" className={btnSecondary} onClick={() => setStartPanel(null)} disabled={updating}>
                Cancel
              </button>
              {launched ? (
                <form action={updateAction}>
                  {programFields(days, startPanel.date, startPanel.time)}
                  <button type="submit" className={btnPrimary} disabled={updating} onClick={() => (setLaunchDate(startPanel.date), setLaunchTime(startPanel.time))} data-start-save="">
                    {updating ? "Saving…" : "Save changes"}
                  </button>
                </form>
              ) : (
                <button type="button" className={btnPrimary} onClick={() => (setLaunchDate(startPanel.date), setLaunchTime(startPanel.time), setStartPanel(null))} data-start-done="">
                  Done
                </button>
              )}
            </>
          }
        >
          <div className="grid gap-4">
            <label className="text-[13px] font-semibold text-fg">
              Start date (IST)
              <input type="date" min={launched ? undefined : todayIst} value={startPanel.date} onChange={(e) => setStartPanel({ ...startPanel, date: e.target.value })} className={cn(field, "mt-1 w-full text-[14px]")} />
            </label>
            <label className="text-[13px] font-semibold text-fg">
              Start time (IST)
              <input type="time" value={startPanel.time} onChange={(e) => setStartPanel({ ...startPanel, time: e.target.value })} className={cn(field, "mt-1 w-full text-[14px]")} />
            </label>
            <label className="text-[13px] font-semibold text-fg">
              Medium
              <select value="english" disabled className={cn(field, "mt-1 w-full text-[14px]")} aria-describedby="medium-note">
                <option value="english">English</option>
              </select>
              <span id="medium-note" className="mt-1 block text-[12px] font-normal text-fg-secondary">
                English only for now.
              </span>
            </label>
          </div>
        </StudioDrawer>
      )}

      {/* ---- launch confirm (the only caller of the launch action) */}
      <Dialog
        open={confirmLaunch}
        onOpenChange={setConfirmLaunch}
        title={`Launch the ${examTitle} daily program?`}
        description={`From ${startsLabel}, students get one free mock a day on the ${activeDays.length} days that are on.`}
        footer={
          <form action={launchAction} className="flex flex-wrap justify-end gap-2" data-launch-confirm="">
            {programFields(days, launchDate, launchTime)}
            <button type="button" className={btnSecondary} onClick={() => setConfirmLaunch(false)} disabled={launching}>
              Cancel
            </button>
            <button type="submit" className={btnPrimary} disabled={launching || !launchValidation.isValid} data-launch-confirm-submit="">
              {launching ? "Launching…" : "Launch program"}
            </button>
          </form>
        }
      >
        <ul className="grid gap-1 text-[14px] text-fg">
          <li>Active days: {activeDays.length} of 7</li>
          <li>Questions a week: {weeklyQuestions}</li>
          <li>Medium: English</li>
        </ul>
        {!launchValidation.isValid && (
          <p role="alert" className="mt-3 rounded-card border border-danger-200 bg-danger-50 px-3 py-2 text-[14px] text-danger-800" data-launch-invalid="">
            {actionErrorMessage(launchValidation, "The start date and time must be in the future (IST).")} Change it in Edit start and medium.
          </p>
        )}
      </Dialog>

      {/* ---- stop confirm (typed DEACTIVATE, as before) */}
      <Dialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        title={`Stop the ${examTitle} daily program?`}
        description="Every scheduled day stops. Student attempts, answers and results are kept."
        footer={
          <form action={stopAction} className="flex flex-wrap justify-end gap-2" data-stop-confirm="">
            <input type="hidden" name="categoryId" value={examId} />
            <input type="hidden" name="confirmationText" value={stopText} />
            <button type="button" className={btnSecondary} onClick={() => setConfirmStop(false)} disabled={stopping}>
              Cancel
            </button>
            <button type="submit" className={cn(btnPrimary, "bg-danger-700 hover:bg-danger-800")} disabled={stopping || stopText !== "DEACTIVATE"} data-stop-confirm-submit="">
              {stopping ? "Stopping…" : "Stop program"}
            </button>
          </form>
        }
      >
        <label className="text-[14px] font-semibold text-fg">
          Type DEACTIVATE to confirm
          <input value={stopText} onChange={(e) => setStopText(e.target.value)} className={cn(field, "mt-1 w-full font-mono text-[14px]")} autoComplete="off" />
        </label>
      </Dialog>
    </section>
  );
}

function DayFields({
  day,
  patterns,
  onChange,
  onToggleSection,
}: {
  day: DailyMockDayConfig;
  patterns: AdminCategoryDailyProgramData["availablePatterns"];
  onChange: <K extends keyof DailyMockDayConfig>(dow: DailyMockDayConfig["dayOfWeek"], key: K, value: DailyMockDayConfig[K]) => void;
  onToggleSection: (dow: DailyMockDayConfig["dayOfWeek"], sectionId: string) => void;
}) {
  const sections = patterns.find((p) => p.id === day.patternId)?.sections || [];
  const ctl = cn(field, "mt-1 w-full text-[14px]");
  const lbl = "text-[13px] font-semibold text-fg";
  const num = (key: "questionCount" | "durationMinutes" | "totalMarks" | "negativeMark", label: string, step?: string) => (
    <label className={lbl}>
      {label}
      <input type="number" min={0} step={step} value={day[key]} onChange={(e) => onChange(day.dayOfWeek, key, Number(e.target.value))} className={ctl} />
    </label>
  );
  return (
    <div className="grid gap-4" data-day-panel={day.dayOfWeek}>
      <label className={lbl}>
        Format
        <select value={day.testType} onChange={(e) => onChange(day.dayOfWeek, "testType", e.target.value as DailyMockDayConfig["testType"])} className={ctl}>
          <option value="daily_sectional">Sectional</option>
          <option value="mixed">Mixed</option>
          <option value="full_mock">Full mock</option>
        </select>
      </label>
      <label className={lbl}>
        Pattern
        <select value={day.patternId} onChange={(e) => onChange(day.dayOfWeek, "patternId", e.target.value)} className={ctl}>
          {patterns.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {day.testType === "daily_sectional" && sections.length > 0 ? (
        <label className={lbl}>
          Section
          <select value={day.activeSectionId || sections[0]?.id} onChange={(e) => onChange(day.dayOfWeek, "activeSectionId", e.target.value)} className={ctl}>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.questionCount} questions)
              </option>
            ))}
          </select>
        </label>
      ) : day.testType === "mixed" && sections.length > 0 ? (
        <fieldset>
          <legend className={lbl}>Sections</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {sections.map((s) => {
              const on = (day.activeSectionIds || []).includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onToggleSection(day.dayOfWeek, s.id)}
                  className={cn("focus-ring inline-flex min-h-12 items-center rounded-full border px-3.5 text-[13px] font-medium", on ? "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text" : "border-cl-line bg-cl-white text-cl-charcoal")}
                >
                  {s.name} ({s.questionCount})
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : (
        <p className="text-[14px] text-fg-secondary">All {sections.length} sections of the pattern.</p>
      )}
      <div className="grid grid-cols-2 gap-3">
        {num("questionCount", "Questions")}
        {num("durationMinutes", "Minutes")}
        {num("totalMarks", "Marks")}
        {num("negativeMark", "Negative mark", "0.25")}
      </div>
    </div>
  );
}
