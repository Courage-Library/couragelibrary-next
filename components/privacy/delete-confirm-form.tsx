"use client";

import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react";
import Script from "next/script";
import { confirmDeleteWithGoogleAction, confirmDeleteWithPasswordAction } from "@/app/(site)/settings/account/delete/confirm/actions";
import { DELETE_CONFIRM_PATH, DELETE_ERRORS, UNDERSTOOD_FIELD, type DeleteErrorCode } from "@/lib/privacy/account-deletion";
import { PasswordField } from "@/components/auth/password-field";
import { checkPassword, useFieldCheck } from "@/components/forms/field-check";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { useCaptchaGate } from "@/components/auth/use-captcha-gate";
import { AuthDivider } from "@/components/auth/auth-ui";
import { CloudflareLine, focusGoogleButton, SecurityCheckCard, SecuritySlot, SecurityWaiting } from "@/components/auth/security-check";
import { DANGER_CLASS, ErrorBox } from "@/components/privacy/deletion-ui";
import type { CaptchaConfig } from "@/lib/auth/captcha";
import type { AuthGoogleConfig } from "@/lib/auth/google-config";
import { SURVEY_FIELD, SURVEY_STORAGE_KEY, parseSurveyField } from "@/lib/settings/delete-survey";

/**
 * PRIVACY-1 Phase A, screen 3 (mockup 127): "Continue with Google" (only for an account with a Google sign-in, and
 * only with Google sign-in on), "or", the password box (only for an account with a password) and the red "Delete my
 * account" button. The Google button is Google's own (GIS, outline / large), set up like the sign-in page's but wired
 * to the delete action. AUTH-HARDEN-1 (owner decision 2, 2026-12-21) applies here as on every Google sign-in: no
 * Turnstile token on the Google path (Google's signed ID token + our single-use nonce are the checks); the password
 * path keeps Turnstile, started on the form's first touch, with the security slot above the red button. A failed Google try reloads the page in FULL (a fresh single-use nonce), with the fixed error
 * code in ?e=. One Turnstile widget serves both, as on the sign-in page.
 * ONBOARD-FIX-1 Part B (188): the optional survey answers from the Settings popup are read ONCE from sessionStorage
 * (then removed), checked, and sent with either sign-in path as one field; no answers → nothing is sent.
 */
function useSurveyAnswers(): string | null {
  const [survey, setSurvey] = useState<string | null>(null);
  useEffect(() => {
    try {
      const p = parseSurveyField(window.sessionStorage.getItem(SURVEY_STORAGE_KEY));
      window.sessionStorage.removeItem(SURVEY_STORAGE_KEY);
      setSurvey(p ? JSON.stringify(p) : null);
    } catch {
      setSurvey(null); // storage blocked: the deletion works without the survey
    }
  }, []);
  return survey;
}

export function DeleteConfirmForm({ google, captcha, hasPassword, initialError }: { google: AuthGoogleConfig; captcha: CaptchaConfig; hasPassword: boolean; initialError: DeleteErrorCode | null }) {
  const [state, formAction, isPending] = useActionState(confirmDeleteWithPasswordAction, null);
  const gate = useCaptchaGate(!!captcha);
  // FORM-VALIDATION-STYLE: our messages, never the browser tooltip (the form is noValidate)
  const fields = useFieldCheck({ password: checkPassword });
  const error = state?.error ?? (initialError ? DELETE_ERRORS[initialError] : null);
  const code = state?.code ?? initialError ?? undefined;
  const survey = useSurveyAnswers();

  return (
    <div className="flex flex-col gap-4" data-delete-confirm="">
      {error && <ErrorBox code={code}>{error}</ErrorBox>}
      {google && <GoogleReauthButton clientId={google.clientId} nonceHash={google.nonceHash} survey={survey} />}
      {google && hasPassword && <AuthDivider label="or" />}
      {hasPassword && (
        <form action={formAction} onSubmit={(e) => fields.guard(e, gate.guard)} onFocus={gate.start} onBlur={fields.onBlur} onChange={fields.onChange} noValidate className="flex flex-col gap-4" data-delete-password-form="">
          <input type="hidden" name={UNDERSTOOD_FIELD} value="1" />
          {survey && <input type="hidden" name={SURVEY_FIELD} value={survey} />}
          <PasswordField id="delete-password" name="password" label="Password" autoComplete="current-password" error={fields.errors.password} />
          {captcha && (
            <SecuritySlot
              interactive={gate.interactive}
              card={
                gate.phase === "failed" && (
                  <SecurityCheckCard
                    onRetry={gate.retry}
                    errorCode={gate.errorCode}
                    fallback={google ? { label: "Continue with Google instead", onClick: focusGoogleButton } : undefined}
                  />
                )
              }
            >
              <TurnstileWidget siteKey={captcha.siteKey} action="login" resetKey={state} onToken={gate.onToken} onStatus={gate.onStatus} onInteractive={gate.onInteractive} onError={gate.onError} controlsRef={gate.controlsRef} />
            </SecuritySlot>
          )}
          <button type="submit" className={DANGER_CLASS} aria-busy={isPending} data-delete-submit="">
            {isPending ? "Deleting…" : "Delete my account"}
          </button>
          {gate.phase === "waiting" && !gate.interactive && <SecurityWaiting />}
          {captcha && <CloudflareLine />}
        </form>
      )}
      <p className="text-center text-body-sm text-cl-slate">You&apos;ll be signed out on all devices.</p>
    </div>
  );
}

function GoogleReauthButton({ clientId, nonceHash, survey }: { clientId: string; nonceHash: string; survey: string | null }) {
  // GIS keeps the first callback: read the answers through a ref so a later read still reaches the action
  const surveyRef = useRef(survey);
  surveyRef.current = survey;
  const slot = useRef<HTMLDivElement>(null);
  const initialised = useRef(false);
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  const setUp = useCallback(() => {
    const gsi = window.google?.accounts?.id;
    if (!gsi || !slot.current || initialised.current) return;
    initialised.current = true;
    gsi.initialize({
      client_id: clientId,
      nonce: nonceHash,
      ux_mode: "popup",
      auto_select: false,
      cancel_on_tap_outside: true,
      itp_support: true,
      use_fedcm_for_button: true,
      callback: (response) => {
        const credential = response.credential;
        startTransition(async () => {
          // success redirects on the server; only a fixed-code failure comes back → full reload (fresh nonce)
          const r = await confirmDeleteWithGoogleAction(credential, "1", surveyRef.current);
          if (!r) return;
          setFailed(true);
          // the reload reads the answers again (they were removed when first read)
          try {
            if (surveyRef.current) window.sessionStorage.setItem(SURVEY_STORAGE_KEY, surveyRef.current);
          } catch {
            /* storage blocked: retry without the survey */
          }
          window.location.replace(`${DELETE_CONFIRM_PATH}?${UNDERSTOOD_FIELD}=1&e=${encodeURIComponent(r.code ?? "google-failed")}`);
        });
      },
    });
    gsi.renderButton(slot.current, {
      type: "standard",
      theme: "outline",
      size: "large",
      text: "continue_with",
      shape: "rectangular",
      logo_alignment: "center",
      width: Math.min(Math.max(slot.current.offsetWidth, 200), 400),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set up ONCE per page (a fresh nonce needs a full reload)
  }, [clientId, nonceHash]);

  return (
    <div className="flex flex-col gap-3" data-google-reauth="">
      <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" onReady={setUp} />
      <div role="group" aria-label="Continue with Google" aria-busy={pending} tabIndex={-1} data-google-group="" className="flex min-h-12 w-full items-center justify-center outline-none">
        <div ref={slot} className="w-full max-w-[400px]" data-google-slot="" />
      </div>
      {(pending || failed) && (
        <p role="status" className="text-center text-body-sm text-cl-slate">
          Checking it&apos;s you…
        </p>
      )}
    </div>
  );
}
