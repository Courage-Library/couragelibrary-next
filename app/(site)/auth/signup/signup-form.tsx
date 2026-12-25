"use client";

import { Suspense, useActionState, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { signupAction } from "@/app/(site)/auth/actions";
import { authNotice } from "@/lib/auth/messages";
import { GoogleSignInButton } from "@/components/auth/google-signin-button";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { useCaptchaGate } from "@/components/auth/use-captcha-gate";
import { LazyCodeScreen, loadCodeScreen } from "@/components/auth/code-screen-lazy";
import { AuthDivider, AuthHeading, AuthInput, AuthNotice, PRIMARY_BUTTON_CLASS } from "@/components/auth/auth-ui";
import { CloudflareLine, googleFallbackAction, SecurityCheckCard, SecuritySlot, SecurityWaiting } from "@/components/auth/security-check";
import { PasswordField } from "@/components/auth/password-field";
import { ConsentCheckbox, CONSENT_ERROR } from "@/components/auth/consent-checkbox";
import { errorSlot } from "@/components/auth/auth-errors";
import { FormError } from "@/components/forms/form-error";
import { checkEmail, checkName, checkNewPassword, useFieldCheck } from "@/components/forms/field-check";
import type { CaptchaConfig } from "@/lib/auth/captcha";
import type { AuthGoogleConfig } from "@/lib/auth/google-config";
import type { AuthPreview } from "@/app/(site)/auth/login/login-form";
import type { AuthState } from "@/app/(site)/auth/actions";
import type { CodePreview } from "@/lib/auth/otp";

/**
 * AUTH-UX-1 (spec §4) — Create account. The FIRST element is the one consent ("I agree to the Terms and Privacy
 * Policy, and confirm I'm eligible to create an account." — AGE_CONFIRM_LABEL, field ageConfirmed). It gates BOTH
 * "Sign up with Google" and the email form: unticked → an inline error on the box, focus on it, nothing is sent (the
 * Google flow never starts). Ticked → the email form sends ageConfirmed=on and Google sends ageConfirmed === true —
 * the server's enforcement and recording are unchanged (AGE-18 / AUTH-HARDEN-1). Fields: Full name, Email, Password
 * (eye toggle, 4-step strength, the real rule as hint). AUTH-1 2a: identical answer for new and existing addresses.
 */
export function SignupForm({ captcha = null, google = null, preview }: { captcha?: CaptchaConfig; google?: AuthGoogleConfig; preview?: AuthPreview & { consentError?: boolean; code?: CodePreview } }) {
  const [actionState, formAction, isPending] = useActionState(signupAction, null);
  const state = preview?.state ?? actionState;
  const gate = useCaptchaGate(!!captcha);
  const phase = preview?.security ?? gate.phase;
  const interactive = preview?.interactive ?? gate.interactive;
  const searchParams = useSearchParams();
  const m = searchParams.get("m");
  const notice = authNotice(m);
  const next = (searchParams.get("next") ?? "").slice(0, 1024);

  const consentRef = useRef<HTMLInputElement>(null);
  const [ticked, setTicked] = useState(false);
  const [consentError, setConsentError] = useState(preview?.consentError === true);
  const blockConsent = useCallback(() => {
    setConsentError(true);
    consentRef.current?.focus();
  }, []);
  const isTicked = useCallback(() => consentRef.current?.checked === true, []);

  const slot = state?.error ? errorSlot(state.code) : null;
  const noticeSlot = notice && notice.tone === "error" ? errorSlot(m) : null;
  // AUTH-HARDEN-1: never on top of Cloudflare's own tick box
  const showSecurityCard = !interactive && (phase === "failed" || slot === "captcha" || (!state?.error && noticeSlot === "captcha"));
  // SEC1D fix: the server-returned captcha code rides on the card (never a client-only failure)
  const securityCode = slot === "captcha" ? state?.code : !state?.error && noticeSlot === "captcha" ? (m ?? undefined) : undefined;
  const emailRef = useRef<HTMLInputElement>(null);
  // EMAIL-OTP: the address the code went to, raw = exactly what the action sent (kept in memory only, never in the URL); "Change it" dismisses this answer
  const sentTo = useRef(preview?.code?.email ?? "");
  const [dismissed, setDismissed] = useState<AuthState | null>(null);
  const codeWanted = state?.code === "check-email" && state !== dismissed;
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!state?.error) return;
    if (slot === "consent") consentRef.current?.focus();
    else if (slot === "email") emailRef.current?.focus();
    else if (slot === "form") alertRef.current?.focus();
  }, [state, slot]);

  // FORM-VALIDATION-STYLE: our messages, never the browser tooltip (the form is noValidate)
  const fields = useFieldCheck({ fullName: checkName, email: checkEmail, password: checkNewPassword });
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    // every message shows at once; the consent comes first (it is the first field): unticked → nothing is sent
    const bad = fields.check(e.currentTarget);
    if (!isTicked() || bad) {
      e.preventDefault();
      if (!isTicked()) blockConsent();
      else bad?.focus();
      return;
    }
    gate.guard(e);
  };

  if (codeWanted) {
    // EMAIL-OTP: the same screen for a new and an existing address (anti-enumeration)
    return (
      <Suspense>
        <LazyCodeScreen kind="signup" email={sentTo.current} captcha={captcha} onChangeEmail={() => setDismissed(state)} preview={preview?.code} />
      </Suspense>
    );
  }

  const consentMessage = consentError || slot === "consent" ? CONSENT_ERROR : null;
  return (
    <>
      <AuthHeading title="Create your free account" sub="Takes less than a minute." />
      {notice && !state?.error && notice.tone !== "error" && <AuthNotice text={notice.text} code={m ?? undefined} />}
      <ConsentCheckbox
        ref={consentRef}
        id="signup-consent"
        error={consentMessage ?? (noticeSlot === "consent" && !state?.error ? CONSENT_ERROR : null)}
        onChange={(c) => {
          setTicked(c);
          if (c) setConsentError(false);
        }}
        form="signup-form"
      />
      {google && (
        <>
          <GoogleSignInButton
            clientId={google.clientId}
            nonceHash={google.nonceHash}
            next={next}
            surface="signup"
            consent={{ ticked, isTicked, onBlocked: blockConsent }}
          />
          <AuthDivider label="or with email" />
        </>
      )}
      <form id="signup-form" action={formAction} onSubmit={onSubmit} onFocus={gate.start} onFocusCapture={loadCodeScreen} onSubmitCapture={() => (sentTo.current = emailRef.current!.value)} onBlur={fields.onBlur} onChange={fields.onChange} noValidate className="flex flex-col gap-4" data-auth-form="signup">
        {next && <input type="hidden" name="next" value={next} />}
        <AuthInput id="signup-name" label="Full name" name="fullName" autoComplete="name" required error={fields.errors.fullName} />
        <AuthInput ref={emailRef} id="signup-email" label="Email" name="email" type="email" inputMode="email" autoComplete="email" defaultValue={sentTo.current} required error={fields.errors.email || (slot === "email" ? state?.error : null)} errorCode={fields.errors.email ? null : state?.code} />
        <PasswordField id="signup-password" name="password" label="Password" autoComplete="new-password" withStrength error={fields.errors.password || (slot === "password" ? state?.error : null)} errorCode={fields.errors.password ? null : state?.code} />
        {slot === "form" && (
          <FormError ref={alertRef} id="signup-error" code={state?.code ?? ""}>
            {state?.error}
          </FormError>
        )}
        {/* DESIGN-V2-1 P2 (option B): an error-tone ?m= notice is not tied to a field → the quiet line above the button */}
        {notice && !state?.error && notice.tone === "error" && noticeSlot !== "captcha" && noticeSlot !== "consent" && (
          <FormError id="signup-notice" code={m ?? ""}>
            {notice.text}
          </FormError>
        )}
        {(captcha || showSecurityCard) && (
          <SecuritySlot
            interactive={interactive}
            card={
              showSecurityCard && (
                <SecurityCheckCard
                  onRetry={gate.retry}
                  code={securityCode}
                  errorCode={preview?.errorCode ?? gate.errorCode}
                  fallback={google ? { label: "Continue with Google instead", onClick: googleFallbackAction({ isTicked, onBlocked: blockConsent }) } : undefined}
                />
              )
            }
          >
            {captcha && <TurnstileWidget siteKey={captcha.siteKey} action="signup" resetKey={state} onToken={gate.onToken} onStatus={gate.onStatus} onInteractive={gate.onInteractive} onError={gate.onError} controlsRef={gate.controlsRef} />}
          </SecuritySlot>
        )}
        <button type="submit" className={PRIMARY_BUTTON_CLASS} aria-busy={isPending} data-auth-submit="">
          {isPending ? "Creating your account…" : "Create account"}
        </button>
        {phase === "waiting" && !interactive && <SecurityWaiting />}
        {captcha && <CloudflareLine />}
      </form>
      <p className="flex flex-wrap items-center justify-center gap-x-1 text-body-sm text-cl-slate">
        Already have an account?
        <Link href="/auth/login" className="focus-ring inline-flex min-h-12 items-center font-semibold text-cl-blue-text underline-offset-2 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
