"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { SETTINGS_COPY } from "@/content/settings";
import { CONFIRM_STEP, SURVEY, canNext, canRequestDeletion, nextStep, previousStep } from "@/lib/settings/delete-survey";
import { Popup, PopupActions, PopupText } from "./popup";
import { Row, RowCard, btn, btnDanger, btnPrimary, opt } from "./settings-ui";

const C = SETTINGS_COPY.deletion;

/**
 * ONBOARD-FIX-1 (mockup v4) — "Delete my account" while the in-app deletion is OFF (ACCOUNT_DELETION_ENABLED, PRIVACY-1;
 * the switch is not touched): 4 questions one at a time (fixed choices, Skip / Previous; Next only with an answer), then
 * "Are you sure?" with the Privacy Policy line and a tick box. The final button keeps TODAY's behaviour: the e-mail
 * request (LEGAL-PAGES-1). The answers are NOT stored or sent in Part A (they stay in this popup); Part B (migration 187)
 * stores the codes with no user id, and the 15-day cool-off text appears only then.
 */
export function DeleteRequestFlow({ requestHref, children }: { requestHref: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<(string | null)[]>(() => SURVEY.map(() => null));
  const [ticked, setTicked] = useState(false);
  const start = () => {
    setStep(0);
    setAnswers(SURVEY.map(() => null));
    setTicked(false);
    setOpen(true);
  };
  const q = SURVEY[step];
  return (
    <>
      <RowCard danger>
        <Row icon={Trash2} red label={children} value={C.rowNote} onClick={start} data={{ row: "delete-account" }} />
      </RowCard>
      <Popup name="delete-account" open={open} onClose={() => setOpen(false)} icon={Trash2} title={step < CONFIRM_STEP ? C.title : C.sureTitle}>
        <div className="mb-3.5 mt-1 flex gap-1.5" aria-hidden="true" data-delete-progress={step}>
          {[0, 1, 2, 3, 4].map((i) => (
            <i key={i} className={`h-1 flex-1 rounded ${i <= step ? "bg-cl-blue" : "bg-cl-line"}`} />
          ))}
        </div>
        {q ? (
          <div data-delete-step={step}>
            <p className="sr-only">{C.stepLabel(step + 1, SURVEY.length)}</p>
            <p id={`del-q-${step}`} className="mb-3 text-[15px] font-semibold text-cl-charcoal">
              {step + 1}. {q.text}
            </p>
            <div role="radiogroup" aria-labelledby={`del-q-${step}`} className="grid gap-2">
              {q.choices.map((c) => {
                const on = answers[step] === c.code;
                return (
                  <button
                    key={c.code}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={opt(on)}
                    onClick={() => setAnswers((a) => a.map((x, i) => (i === step ? c.code : x)))}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
            <PopupActions>
              {step === 0 ? (
                <button type="button" className={btn} onClick={() => setOpen(false)}>
                  {SETTINGS_COPY.cancel}
                </button>
              ) : (
                <button type="button" className={btn} onClick={() => setStep(previousStep(step))}>
                  {C.previous}
                </button>
              )}
              <button type="button" className={btn} onClick={() => setStep(nextStep(step))} data-delete-skip="">
                {C.skip}
              </button>
              <button type="button" className={btnPrimary} disabled={!canNext(step, answers)} onClick={() => setStep(nextStep(step))} data-delete-next="">
                {C.next}
              </button>
            </PopupActions>
          </div>
        ) : (
          <div data-delete-step="confirm">
            <p className="my-2.5 rounded-control bg-danger-50 px-3.5 py-3 text-[13.5px] text-danger-700">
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
              <button type="button" className={btn} onClick={() => setStep(previousStep(step))}>
                {C.previous}
              </button>
              <button
                type="button"
                className={btnDanger}
                disabled={!canRequestDeletion(step, ticked)}
                data-delete-request=""
                onClick={() => {
                  if (!canRequestDeletion(step, ticked)) return;
                  // today's behaviour (switch OFF): the e-mail request from the registered address
                  window.location.href = requestHref;
                  setOpen(false);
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
