"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Check, Clock, Globe, Minus, MoreHorizontal, Plus, Search, Trash2 } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { ExamLogoBadge } from "@/components/exams/exam-logo-badge";
import { FIELD_ERROR_CLASS, FieldError, FormError } from "@/components/forms/form-error";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { MAX_EXAMS, filterExams, makeMain, type ListedExam } from "@/lib/onboarding/schema";
import { OWN_TIME_MAX, OWN_TIME_MIN, STUDY_MINUTES, formatMinutes, isOwnTime, ownDateDays, ownDateFrom, ownDateMonths, stepOwnTime } from "@/lib/settings/study-plan";
import type { SettingsWindowData, WindowExam } from "@/lib/settings/window-data";
import { saveLanguageAction, saveMyExamsAction, saveStudyPlanAction, type SettingsSaveCode } from "@/app/(site)/settings/actions";
import { Popup, PopupActions, PopupText } from "../popup";
import { PaneTitle, Row, RowCard, SettingsSection, Tag, btn, btnPrimary, fieldLabel, hint, inputCls, opt } from "../settings-ui";

const C = SETTINGS_COPY.preparation;
const ERR: Partial<Record<SettingsSaveCode, string>> = { NOT_SIGNED_IN: SETTINGS_COPY.signedOut };
type PrepPopup = { kind: "addExam" } | { kind: "examMenu"; slug: string } | { kind: "studyTime" } | { kind: "dates" } | { kind: "language" } | null;

/**
 * ONBOARD-FIX-1 (mockup v4) — Settings › Preparation. My exams: one row per exam with its logo (EXAM-LOGO-1; initials
 * tile when there is none), "Main", and a ⋯ menu popup (Make main / Remove — the only exam cannot be removed); "Add an
 * exam · N more allowed" opens a search popup. Study plan: daily time (presets; the own time 10 min–10 h waits for
 * migration 186) and exam dates (month + day, no native date picker; the official date always wins). Language: a popup
 * with a dropdown. Every save goes through the Phase C actions (session user only; the database checks again).
 */
export function PreparationPane({ data, arrival }: { data: SettingsWindowData; arrival: "addExam" | "studyTime" | null }) {
  const [popup, setPopup] = useState<PrepPopup>(arrival ? { kind: arrival } : null);
  const close = () => setPopup(null);
  const [picks, setPicks] = useState(data.picks);
  const [status, setStatus] = useState<string | null>(null);
  const bySlug = useMemo(() => new Map(data.exams.map((e) => [e.slug, e])), [data.exams]);
  const ownDates = Object.fromEntries(data.planExams.filter((e) => !e.official && e.own).map((e) => [e.slug, e.own as string]));

  if (!data.onboarding) {
    return (
      <>
        <PaneTitle id="pane-preparation">{SETTINGS_COPY.categories.preparation}</PaneTitle>
        <p className="rounded-card border border-cl-line bg-cl-white p-4 text-body-sm text-cl-slate">{C.prepOff}</p>
      </>
    );
  }
  const menuExam = popup?.kind === "examMenu" ? bySlug.get(popup.slug) : undefined;
  return (
    <>
      <PaneTitle id="pane-preparation">{SETTINGS_COPY.categories.preparation}</PaneTitle>
      <SettingsSection id="prep-exams" title={C.exams} sub={C.examsSub}>
        {picks.length === 0 ? (
          <p className="rounded-card border border-cl-line bg-cl-white p-4 text-body-sm text-cl-slate">{C.none}</p>
        ) : (
          <RowCard>
            {picks.map((slug, i) => {
              const e = bySlug.get(slug);
              if (!e) return null;
              return (
                <li key={slug} className="flex min-h-14 items-center gap-3.5 border-b border-cl-line px-4 py-3 text-body-sm last:border-b-0" data-exam-row={slug}>
                  <ExamLogoBadge logo={e.logo} name={e.title} size="sm" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <b className="font-semibold text-cl-charcoal">{e.title}</b>
                    <span className="text-body-sm text-cl-slate">{data.dateLines[slug] ?? SETTINGS_COPY.examDates.notAnnounced}</span>
                  </span>
                  {e.status === "SOON" && <Tag>{C.soonExam}</Tag>}
                  {i === 0 && <Tag tone="blue">{C.main}</Tag>}
                  <button
                    type="button"
                    aria-label={C.optionsLabel(e.title)}
                    onClick={() => setPopup({ kind: "examMenu", slug })}
                    className="focus-ring grid size-11 shrink-0 place-items-center rounded-control border border-cl-line text-cl-slate hover:border-cl-blue hover:text-cl-blue-text"
                    data-exam-menu={slug}
                  >
                    <MoreHorizontal aria-hidden="true" className="size-5" />
                  </button>
                </li>
              );
            })}
          </RowCard>
        )}
        {picks.length < MAX_EXAMS ? (
          <button
            type="button"
            onClick={() => setPopup({ kind: "addExam" })}
            className="focus-ring mt-2.5 flex min-h-12 w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-cl-line p-3.5 font-semibold text-cl-blue-text hover:border-cl-blue hover:bg-cl-blue-tint"
            data-add-exam=""
          >
            <Icon icon={Plus} size={18} />
            {C.add} <span className="font-medium text-cl-slate">{C.addMore(MAX_EXAMS - picks.length)}</span>
          </button>
        ) : (
          <p className="mt-2.5 text-body-sm text-cl-slate">{C.full}</p>
        )}
        <p aria-live="polite" className="mt-2 text-body-sm text-cl-slate">
          {status}
        </p>
      </SettingsSection>
      <SettingsSection id="prep-plan" title={C.studyPlan} sub={C.studyPlanSub}>
        <RowCard>
          <Row icon={Clock} label={C.studyTime} value={data.minutes ? formatMinutes(data.minutes) : C.notSet} onClick={() => setPopup({ kind: "studyTime" })} data={{ row: "study-time" }} />
          <Row icon={CalendarDays} label={C.examDates} value={C.examDatesNote} onClick={() => setPopup({ kind: "dates" })} data={{ row: "exam-dates" }} />
        </RowCard>
      </SettingsSection>
      <SettingsSection id="prep-language" title={C.language} sub={C.languageSub}>
        <RowCard>
          <Row icon={Globe} label={C.language} value={<span lang={data.language}>{SETTINGS_COPY.languageValue[data.language]}</span>} onClick={() => setPopup({ kind: "language" })} data={{ row: "language" }} />
        </RowCard>
      </SettingsSection>

      <Popup
        name="exam-menu"
        open={popup?.kind === "examMenu" && !!menuExam}
        onClose={close}
        title={menuExam?.title ?? ""}
        titleLead={menuExam ? <ExamLogoBadge logo={menuExam.logo} name={menuExam.title} size="sm" /> : null}
      >
        {menuExam && (
          <ExamMenu
            exam={menuExam}
            picks={picks}
            onSaved={(next, msg) => {
              setPicks(next);
              setStatus(msg);
              close();
            }}
            onClose={close}
          />
        )}
      </Popup>
      <Popup name="add-exam" open={popup?.kind === "addExam"} onClose={close} icon={Plus} title={SETTINGS_COPY.addExam.title}>
        <AddExam
          exams={data.exams}
          picks={picks}
          onSaved={(next, msg) => {
            setPicks(next);
            setStatus(msg);
            close();
          }}
        />
      </Popup>
      <Popup name="study-time" open={popup?.kind === "studyTime"} onClose={close} icon={Clock} title={SETTINGS_COPY.studyTime.title}>
        <StudyTime minutes={data.minutes} ownDates={ownDates} onClose={close} />
      </Popup>
      <Popup name="exam-dates" open={popup?.kind === "dates"} onClose={close} icon={CalendarDays} title={SETTINGS_COPY.examDates.title}>
        <ExamDates data={data} bySlug={bySlug} onClose={close} />
      </Popup>
      <Popup name="language" open={popup?.kind === "language"} onClose={close} icon={Globe} title={SETTINGS_COPY.languagePopup.title}>
        <LanguagePicker value={data.language} onClose={close} />
      </Popup>
    </>
  );
}

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ code: SettingsSaveCode }>, onOk: () => void, invalid?: string) => {
    setError(null);
    start(async () => {
      const r = await fn().catch(() => ({ code: "FAILED" as const }));
      if (r.code === "SAVED") {
        onOk();
        router.refresh();
      } else setError(r.code === "INVALID" && invalid ? invalid : (ERR[r.code] ?? SETTINGS_COPY.error));
    });
  };
  return { pending, error, run };
}

/** ⋯ menu: Make main / Remove. Guard: the only exam cannot be removed (there is always a main exam). */
function ExamMenu({ exam, picks, onSaved, onClose }: { exam: WindowExam; picks: string[]; onSaved: (next: string[], msg: string) => void; onClose: () => void }) {
  const M = SETTINGS_COPY.examMenu;
  const { pending, error, run } = useSave();
  const isMain = picks[0] === exam.slug;
  const only = picks.length < 2;
  const save = (next: string[], msg: string) => run(() => saveMyExamsAction({ examSlugs: next }), () => onSaved(next, msg));
  return (
    <>
      <PopupText>{M.keep}</PopupText>
      <div className="grid gap-2">
        {!isMain && (
          <button type="button" className={opt(false)} disabled={pending} onClick={() => save(makeMain(picks, exam.slug), M.nowMain(exam.title))} data-make-main="">
            <Icon icon={Check} size={18} />
            {M.makeMain}
          </button>
        )}
        <button type="button" className={opt(false)} disabled={pending || only} aria-disabled={only || undefined} onClick={() => !only && save(picks.filter((x) => x !== exam.slug), M.removed(exam.title))} data-remove-exam="">
          <Icon icon={Trash2} size={18} />
          {M.remove}
          {only ? M.onlyOne : ""}
        </button>
      </div>
      {error && <FormError id="exam-menu-error" className="mt-3">{error}</FormError>}
      <PopupActions>
        <button type="button" className={btn} onClick={onClose}>
          {SETTINGS_COPY.close}
        </button>
      </PopupActions>
    </>
  );
}

/** Add an exam: search the listed exams (not already picked); a tap adds it and saves */
function AddExam({ exams, picks, onSaved }: { exams: WindowExam[]; picks: string[]; onSaved: (next: string[], msg: string) => void }) {
  const A = SETTINGS_COPY.addExam;
  const [query, setQuery] = useState("");
  const { pending, error, run } = useSave();
  const bySlug = useMemo(() => new Map(exams.map((e) => [e.slug, e])), [exams]);
  // the setup's search (live first, then coming soon, A–Z), without the exams already picked
  const list = filterExams(exams.map((e) => ({ ...e, id: null, categorySlug: "" }) as ListedExam), query, "popular")
    .filter((e) => !picks.includes(e.slug))
    .map((e) => bySlug.get(e.slug) as WindowExam);
  return (
    <>
      <label htmlFor="add-exam-q" className={cn(fieldLabel, "mt-3")}>
        {A.search}
      </label>
      <div className="flex min-h-12 items-center gap-2 rounded-control border border-cl-line bg-cl-cloud px-3 focus-within:border-cl-blue">
        <Search aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
        <input id="add-exam-q" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={A.placeholder} autoComplete="off" className="min-h-11 w-full bg-transparent text-base text-cl-charcoal outline-none placeholder:text-cl-slate" />
      </div>
      <div className="mt-3 grid max-h-80 gap-2 overflow-y-auto" data-exam-results="">
        {list.length === 0 ? (
          <p className="text-body-sm text-cl-slate">{A.noResults}</p>
        ) : (
          list.map((e) => (
            <button key={e.slug} type="button" className={opt(false)} disabled={pending} onClick={() => run(() => saveMyExamsAction({ examSlugs: [...picks, e.slug] }), () => onSaved([...picks, e.slug], A.added(e.title)))} data-add-exam-option={e.slug}>
              <ExamLogoBadge logo={e.logo} name={e.title} size="xs" />
              <span className="flex-1">{e.title}</span>
              {e.status === "SOON" && <Tag>{SETTINGS_COPY.preparation.soonExam}</Tag>}
            </button>
          ))
        )}
      </div>
      {error && <FormError id="add-exam-error" className="mt-3">{error}</FormError>}
    </>
  );
}

/** Daily study time (Part B, migration 187): a quick preset OR the own time, 10 min – 10 h in 5-minute steps (− / +) */
function StudyTime({ minutes, ownDates, onClose }: { minutes: number | null; ownDates: Record<string, string>; onClose: () => void }) {
  const T = SETTINGS_COPY.studyTime;
  const [picked, setPicked] = useState<number | null>(isOwnTime(minutes) ? minutes : null);
  const own = picked !== null && !(STUDY_MINUTES as readonly number[]).includes(picked);
  const shown = picked ?? 45;
  const { pending, error, run } = useSave();
  return (
    <>
      <PopupText>{T.sub}</PopupText>
      <div role="radiogroup" aria-label={T.presetsLabel} className="flex flex-wrap gap-2">
        {STUDY_MINUTES.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={picked === m} className={cn(opt(picked === m), "w-auto flex-1 justify-center")} onClick={() => setPicked(m)}>
            {formatMinutes(m)}
          </button>
        ))}
      </div>
      <div
        className={cn("mt-4 flex items-center justify-between gap-3 rounded-control border px-3.5 py-3", own ? "border-cl-blue bg-cl-blue-tint" : "border-cl-line")}
        data-own-time="live"
        data-own-selected={own ? "" : undefined}
      >
        <span className="flex flex-col text-body-sm">
          <b id="own-time-label" className="font-semibold text-cl-charcoal">{T.own}</b>
          <span className="text-caption text-cl-slate">{T.ownNote}</span>
        </span>
        <span role="group" aria-labelledby="own-time-label" className="flex items-center gap-1.5">
          <button type="button" className={cn(btn, "min-w-11 px-0")} aria-label={T.less} disabled={shown <= OWN_TIME_MIN} onClick={() => setPicked(stepOwnTime(shown, -1))} data-own-step="-1">
            <Icon icon={Minus} size={16} />
          </button>
          <output aria-live="polite" className="min-w-20 text-center text-body font-semibold text-cl-charcoal" data-own-value={shown}>
            {formatMinutes(shown)}
          </output>
          <button type="button" className={cn(btn, "min-w-11 px-0")} aria-label={T.more} disabled={shown >= OWN_TIME_MAX} onClick={() => setPicked(stepOwnTime(shown, 1))} data-own-step="1">
            <Icon icon={Plus} size={16} />
          </button>
        </span>
      </div>
      {error && <FormError id="study-time-error" className="mt-3">{error}</FormError>}
      <PopupActions>
        <button type="button" className={btn} onClick={onClose}>
          {SETTINGS_COPY.cancel}
        </button>
        <button type="button" className={btnPrimary} disabled={pending || picked === null} onClick={() => run(() => saveStudyPlanAction({ minutes: picked, ownDates }), onClose)}>
          {pending ? SETTINGS_COPY.saving : SETTINGS_COPY.save}
        </button>
      </PopupActions>
    </>
  );
}

/** Exam dates: month + day selects (no native date picker); the official date is used automatically and cannot be edited */
function ExamDates({ data, bySlug, onClose }: { data: SettingsWindowData; bySlug: Map<string, WindowExam>; onClose: () => void }) {
  const D = SETTINGS_COPY.examDates;
  const months = useMemo(() => ownDateMonths(data.today), [data.today]);
  const [pick, setPick] = useState<Record<string, { month: string; day: string }>>(() =>
    Object.fromEntries(data.planExams.filter((e) => !e.official && e.own).map((e) => [e.slug, { month: (e.own as string).slice(0, 7), day: String(Number((e.own as string).slice(8, 10))) }])),
  );
  const [tried, setTried] = useState(false);
  const { pending, error, run } = useSave();
  const problems: Record<string, string> = {};
  const ownDates: Record<string, string> = {};
  for (const [slug, v] of Object.entries(pick)) {
    if (!v.month && !v.day) continue;
    if (!v.month || !v.day) problems[slug] = D.pickDay;
    else {
      const d = ownDateFrom(v.month, v.day, data.today);
      if (d) ownDates[slug] = d;
      else problems[slug] = D.badDate;
    }
  }
  return (
    <>
      <PopupText>{D.sub}</PopupText>
      {data.planExams.length === 0 && <p className="text-body-sm text-cl-slate">{D.noExams}</p>}
      {data.planExams.map((e) => {
        const ex = bySlug.get(e.slug);
        const v = pick[e.slug] ?? { month: "", day: "" };
        const days = v.month ? ownDateDays(v.month, data.today) : [];
        const bad = tried ? problems[e.slug] : undefined;
        return (
          <div key={e.slug} className="mb-3" data-date-exam={e.slug}>
            <p className="mb-1.5 flex items-center gap-2 text-body-sm font-semibold text-cl-charcoal">
              {ex && <ExamLogoBadge logo={ex.logo} name={ex.title} size="xs" />}
              {e.title}
              {!e.official && <Tag>{D.notAnnounced}</Tag>}
            </p>
            {e.official ? (
              <p className="text-body-sm text-cl-slate">{D.official(e.official.text, e.official.tentative)}</p>
            ) : (
              <>
                <div className="flex gap-2">
                  <select aria-label={D.monthLabel(e.title)} value={v.month} onChange={(x) => setPick({ ...pick, [e.slug]: { month: x.target.value, day: v.day } })} className={cn(inputCls, "flex-1", bad && FIELD_ERROR_CLASS)} aria-invalid={!!bad || undefined} aria-describedby={bad ? `date-err-${e.slug}` : undefined}>
                    <option value="">{D.month}</option>
                    {months.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <select aria-label={D.dayLabel(e.title)} value={v.day} onChange={(x) => setPick({ ...pick, [e.slug]: { month: v.month, day: x.target.value } })} className={cn(inputCls, "max-w-[110px]", bad && FIELD_ERROR_CLASS)} aria-invalid={!!bad || undefined} aria-describedby={bad ? `date-err-${e.slug}` : undefined}>
                    <option value="">{D.day}</option>
                    {(days.length ? days : Array.from({ length: 31 }, (_, i) => i + 1)).map((d) => (
                      <option key={d} value={String(d)}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                {bad && (
                  <div className="mt-1.5">
                    <FieldError id={`date-err-${e.slug}`}>{bad}</FieldError>
                  </div>
                )}
                {(v.month || v.day) && (
                  <button type="button" className="focus-ring mt-1 inline-flex min-h-11 items-center rounded-control px-1 text-body-sm font-semibold text-cl-charcoal hover:underline" onClick={() => setPick({ ...pick, [e.slug]: { month: "", day: "" } })}>
                    {D.remove}
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
      {error && <FormError id="dates-error" className="mt-3">{error}</FormError>}
      <PopupActions>
        <button type="button" className={btn} onClick={onClose}>
          {SETTINGS_COPY.cancel}
        </button>
        <button
          type="button"
          className={btnPrimary}
          disabled={pending || data.planExams.every((e) => e.official)}
          onClick={() => {
            setTried(true);
            if (Object.keys(problems).length) return;
            run(() => saveStudyPlanAction({ minutes: null, ownDates }), onClose, D.badDate);
          }}
        >
          {pending ? SETTINGS_COPY.saving : SETTINGS_COPY.save}
        </button>
      </PopupActions>
    </>
  );
}

/** Language: a dropdown (English / हिंदी); writes language_preference only */
function LanguagePicker({ value, onClose }: { value: "en" | "hi"; onClose: () => void }) {
  const L = SETTINGS_COPY.languagePopup;
  const [lang, setLang] = useState<"en" | "hi">(value);
  const { pending, error, run } = useSave();
  return (
    <>
      <PopupText>{L.sub}</PopupText>
      <label htmlFor="lang-select" className={fieldLabel}>
        {L.label}
      </label>
      <select id="lang-select" value={lang} onChange={(e) => setLang(e.target.value === "hi" ? "hi" : "en")} className={inputCls}>
        <option value="en">{SETTINGS_COPY.languageOption.en}</option>
        <option value="hi" lang="hi">
          {SETTINGS_COPY.languageOption.hi}
        </option>
      </select>
      <p className={hint}>{L.hint}</p>
      {error && <FormError id="lang-error" className="mt-3">{error}</FormError>}
      <PopupActions>
        <button type="button" className={btn} onClick={onClose}>
          {SETTINGS_COPY.cancel}
        </button>
        <button type="button" className={btnPrimary} disabled={pending || lang === value} onClick={() => run(() => saveLanguageAction({ language: lang }), onClose)}>
          {pending ? SETTINGS_COPY.saving : SETTINGS_COPY.save}
        </button>
      </PopupActions>
    </>
  );
}
