"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { STUDY_MINUTES, minutesLabel, isRealDate, type StudyMinutes } from "@/lib/settings/study-plan";
import { saveStudyPlanAction, type SettingsSaveCode } from "@/app/(site)/settings/actions";
import { ScreenTitle, btnPrimary, chip } from "./settings-frame";

const C = SETTINGS_COPY.studyPlan;
const ERR: Partial<Record<SettingsSaveCode, string>> = { NOT_SIGNED_IN: SETTINGS_COPY.signedOut };

export type StudyPlanExam = { slug: string; title: string; official: { text: string; tentative: boolean } | null; own: string | null };

/**
 * ONBOARD-1 Phase C — Study plan (mockup screen 4; decision 119 later questions). Daily time 30 / 60 / 90 / 120 minutes. The
 * official exam date (tentative included) is used automatically; an own date only for an exam that has none, and the
 * official one replaces it once published. fn_save_study_plan checks it all again (migration 183).
 */
export function StudyPlanForm({ minutes, exams, today, maxDate }: { minutes: number | null; exams: StudyPlanExam[]; today: string; maxDate: string }) {
  const router = useRouter();
  const [picked, setPicked] = useState<StudyMinutes | null>((STUDY_MINUTES as readonly number[]).includes(minutes ?? -1) ? (minutes as StudyMinutes) : null);
  const [own, setOwn] = useState<Record<string, string>>(() => Object.fromEntries(exams.filter((e) => !e.official && e.own).map((e) => [e.slug, e.own as string])));
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(exams.filter((e) => !e.official && e.own).map((e) => [e.slug, true])));
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const bad = Object.values(own).some((v) => v && (!isRealDate(v) || v < today || v > maxDate));

  return (
    <section aria-labelledby="plan-title">
      <ScreenTitle id="plan-title" title={C.title} sub={C.sub} />
      <div role="radiogroup" aria-labelledby="time-label">
        <p id="time-label" className="mb-1.5 mt-2.5 text-body-sm font-semibold text-cl-charcoal">
          {C.time}
        </p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {STUDY_MINUTES.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={picked === m} onClick={() => setPicked(m)} className={chip(picked === m)}>
              {minutesLabel(m)}
            </button>
          ))}
        </div>
        {minutes && !picked && <p className="mt-1.5 text-caption text-cl-slate">{C.oldTime(minutes)}</p>}
      </div>

      <p className="mb-1.5 mt-4 text-body-sm font-semibold text-cl-charcoal">{C.date}</p>
      {exams.length === 0 && <p className="rounded-control bg-cl-cloud px-3 py-3 text-sm text-cl-slate">{C.noExams}</p>}
      <ul className="grid gap-2">
        {exams.map((e) => (
          <li key={e.slug} className="rounded-card border border-cl-line p-3 text-body-sm text-cl-slate" data-plan-exam={e.slug}>
            {e.official ? (
              <p>
                <b className="text-cl-charcoal">{e.title}</b> · {C.official(e.title, e.official.text, e.official.tentative).text}
              </p>
            ) : (
              <>
                <p>
                  <b className="text-cl-charcoal">{e.title}</b> · {C.none}
                </p>
                {!open[e.slug] ? (
                  <button type="button" onClick={() => setOpen({ ...open, [e.slug]: true })} className="focus-ring -ml-1 mt-1 inline-flex min-h-12 items-center rounded-control px-1 text-body-sm font-semibold text-cl-blue-text hover:underline">
                    {C.addOwn}
                  </button>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label htmlFor={`own-${e.slug}`} className="sr-only">
                      {C.ownLabel(e.title)}
                    </label>
                    <input
                      id={`own-${e.slug}`}
                      type="date"
                      min={today}
                      max={maxDate}
                      value={own[e.slug] ?? ""}
                      onChange={(ev) => setOwn({ ...own, [e.slug]: ev.target.value })}
                      className="focus-ring min-h-12 rounded-control border border-cl-line bg-cl-white px-3 text-sm text-cl-charcoal"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...own };
                        delete next[e.slug];
                        setOwn(next);
                        setOpen({ ...open, [e.slug]: false });
                      }}
                      className="focus-ring inline-flex min-h-12 items-center rounded-control px-2 text-body-sm font-semibold text-cl-charcoal hover:underline"
                    >
                      {C.removeOwn}
                    </button>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {exams.some((e) => !e.official) && <p className="mt-2 text-caption text-cl-slate">{C.ownHint}</p>}
      {bad && (
        <p role="alert" className="mt-2 text-body-sm font-medium text-cl-charcoal">
          {C.badDate}
        </p>
      )}
      <button
        type="button"
        className={cn(btnPrimary, "mt-4")}
        disabled={pending || bad}
        onClick={() => {
          setStatus(null);
          setError(null);
          const ownDates = Object.fromEntries(Object.entries(own).filter(([, v]) => v));
          start(async () => {
            const r = await saveStudyPlanAction({ minutes: picked, ownDates }).catch(() => ({ code: "FAILED" as const }));
            if (r.code === "SAVED") {
              setStatus(SETTINGS_COPY.saved);
              router.refresh();
            } else setError(r.code === "INVALID" ? C.badDate : (ERR[r.code] ?? SETTINGS_COPY.error));
          });
        }}
      >
        {pending ? SETTINGS_COPY.saving : C.save}
      </button>
      <p aria-live="polite" className="mt-2 text-body-sm text-cl-slate">
        {status}
      </p>
      {error && (
        <p role="alert" className="text-body-sm font-medium text-cl-charcoal">
          {error}
        </p>
      )}
    </section>
  );
}
