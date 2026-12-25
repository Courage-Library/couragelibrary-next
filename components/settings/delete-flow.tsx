"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { SETTINGS_COPY } from "@/content/settings";
import { DELETE_START_PATH } from "@/lib/privacy/account-deletion";
import {
  CONFIRM_STEP,
  SURVEY,
  SURVEY_STORAGE_KEY,
  canNext,
  canRequestDeletion,
  nextStep,
  previousStep,
  surveyPayload,
  type SurveyAnswers,
} from "@/lib/settings/delete-survey";
import { Popup, PopupActions, PopupText } from "./popup";
import { Row, RowCard, btn, btnDanger, btnPrimary, opt } from "./settings-ui";

const C = SETTINGS_COPY.deletion;

/**
 * ONBOARD-FIX-1 (mockup v4) — "Delete my account": 4 questions one at a time (fixed choices, Skip / Previous; Next only
 * with an answer). The PRIVACY-1 switch (ACCOUNT_DELETION_ENABLED) is read on the server (danger-zone.tsx); this file
 * never reads it.
 *   DeleteRequestFlow (switch OFF): then "Are you sure?" with the Privacy Policy line and a tick box; the final button
 *     is the e-mail request (LEGAL-PAGES-1). The answers are NOT stored or sent (they stay in this popup).
 *   DeleteSurveyLink (switch ON, Part B / migration 188): wraps the red "Delete my account" link; the questions come
 *     first, then the in-app "What happens" screen (its own tick) and the fresh sign-in. The answers (codes only) wait in
 *     sessionStorage for the confirm screen, which sends them with the request; without JavaScript the link still works.
 */
export function DeleteRequestFlow({ requestHref, children }: { requestHref: string; children: React.ReactNode }) {
  const s = useSurveySteps();
  const [ticked, setTicked] = useState(false);
  const start = () => {
    setTicked(false);
    s.start();
  };
  return (
    <>
      <RowCard danger>
        <Row icon={Trash2} red label={children} value={C.rowNote} onClick={start} data={{ row: "delete-account" }} />
      </RowCard>
      <Popup name="delete-account" open={s.open} onClose={s.close} icon={Trash2} title={s.step < CONFIRM_STEP ? C.title : C.sureTitle}>
        <Progress step={s.step} of={CONFIRM_STEP + 1} />
        {s.step < CONFIRM_STEP ? (
          <QuestionStep s={s} onNext={() => s.setStep(nextStep(s.step))} />
        ) : (
          <div data-delete-step="confirm">
            <p className="my-2.5 rounded-control bg-danger-50 px-3.5 py-3 text-body-sm text-danger-700">
              {C.policyBefore}
              <a href="/privacy" target="_blank" rel="noopener" className="font-semibold underline underline-offset-2">
                {C.policyLink}
              </a>
              {C.policyAfter}
            </p>
            <PopupText>{C.requestBody}</PopupText>
            <PopupText>{C.lawNote}</PopupText>
            <label className="mt-2.5 flex cursor-pointer items-start gap-2.5 text-body-sm text-cl-charcoal">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-danger-700" checked={ticked} onChange={(e) => setTicked(e.target.checked)} data-delete-tick="" />
              {C.agree}
            </label>
            <PopupActions>
              <button type="button" className={btn} onClick={() => s.setStep(previousStep(s.step))}>
                {C.previous}
              </button>
              <button
                type="button"
                className={btnDanger}
                disabled={!canRequestDeletion(s.step, ticked)}
                data-delete-request=""
                onClick={() => {
                  if (!canRequestDeletion(s.step, ticked)) return;
                  // switch OFF: the e-mail request from the registered address
                  window.location.href = requestHref;
                  s.close();
                }}
              >
                {C.request}
              </button>
            </PopupActions>
          </div>
        )}
      </Popup>
    </>
  );
}

/** switch ON: the questions, then the in-app "What happens" screen (the link's own href) */
export function DeleteSurveyLink({ children }: { children: React.ReactNode }) {
  const s = useSurveySteps();
  const go = () => {
    try {
      const p = surveyPayload(s.answers);
      if (p) window.sessionStorage.setItem(SURVEY_STORAGE_KEY, JSON.stringify(p));
      else window.sessionStorage.removeItem(SURVEY_STORAGE_KEY);
    } catch {
      // storage blocked: the deletion works without the survey
    }
    window.location.assign(DELETE_START_PATH);
  };
  const last = s.step === CONFIRM_STEP - 1;
  return (
    <>
      <span
        className="contents"
        data-delete-survey-link=""
        onClickCapture={(e) => {
          // plain clicks only: a new-tab click (Ctrl / Cmd / middle) keeps the link's normal behaviour
          if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          if (!(e.target instanceof Element) || !e.target.closest("a[href]")) return; // the link only, not its note
          e.preventDefault();
          s.start();
        }}
      >
        {children}
      </span>
      <Popup name="delete-account" open={s.open} onClose={s.close} icon={Trash2} title={C.title}>
        <Progress step={s.step} of={CONFIRM_STEP} />
        <QuestionStep s={s} onNext={() => (last ? go() : s.setStep(nextStep(s.step)))} onSkip={last ? go : undefined} nextLabel={last ? C.continue : C.next} />
        {last && <p className="mt-3 text-caption text-cl-slate" data-delete-survey-note="">{C.surveyNote}</p>}
      </Popup>
    </>
  );
}

function useSurveySteps() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<(string | null)[]>(() => SURVEY.map(() => null));
  return {
    open,
    step,
    answers: answers as SurveyAnswers,
    setStep,
    answer: (code: string) => setAnswers((a) => a.map((x, i) => (i === step ? code : x))),
    start: () => {
      setStep(0);
      setAnswers(SURVEY.map(() => null));
      setOpen(true);
    },
    close: () => setOpen(false),
  };
}
type SurveySteps = ReturnType<typeof useSurveySteps>;

function Progress({ step, of }: { step: number; of: number }) {
  return (
    <div className="mb-3 mt-1 flex gap-1.5" aria-hidden="true" data-delete-progress={step}>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={`h-1 flex-1 rounded ${i <= step ? "bg-cl-blue" : "bg-cl-line"}`} />
      ))}
    </div>
  );
}

function QuestionStep({ s, onNext, onSkip, nextLabel = C.next }: { s: SurveySteps; onNext: () => void; onSkip?: () => void; nextLabel?: string }) {
  const q = SURVEY[s.step];
  if (!q) return null;
  return (
    <div data-delete-step={s.step}>
      <p className="sr-only">{C.stepLabel(s.step + 1, SURVEY.length)}</p>
      <p id={`del-q-${s.step}`} className="mb-3 text-body font-semibold text-cl-charcoal">
        {s.step + 1}. {q.text}
      </p>
      <div role="radiogroup" aria-labelledby={`del-q-${s.step}`} className="grid gap-2">
        {q.choices.map((c) => {
          const on = s.answers[s.step] === c.code;
          return (
            <button key={c.code} type="button" role="radio" aria-checked={on} className={opt(on)} onClick={() => s.answer(c.code)}>
              {c.label}
            </button>
          );
        })}
      </div>
      <PopupActions>
        {s.step === 0 ? (
          <button type="button" className={btn} onClick={s.close}>
            {SETTINGS_COPY.cancel}
          </button>
        ) : (
          <button type="button" className={btn} onClick={() => s.setStep(previousStep(s.step))}>
            {C.previous}
          </button>
        )}
        <button type="button" className={btn} onClick={onSkip ?? (() => s.setStep(nextStep(s.step)))} data-delete-skip="">
          {C.skip}
        </button>
        <button type="button" className={btnPrimary} disabled={!canNext(s.step, s.answers)} onClick={onNext} data-delete-next="">
          {nextLabel}
        </button>
      </PopupActions>
    </div>
  );
}
