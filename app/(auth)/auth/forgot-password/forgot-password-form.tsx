"use client";

import { Suspense, useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { forgotPasswordAction } from "@/app/(site)/auth/actions";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { useCaptchaGate } from "@/components/auth/use-captcha-gate";
import { LazyCodeScreen, loadCodeScreen } from "@/components/auth/code-screen-lazy";
import { AuthHeading, AuthInput, PRIMARY_BUTTON_CLASS } from "@/components/auth/auth-ui";
import { CloudflareLine, SecurityCheckCard, SecuritySlot, SecurityWaiting } from "@/components/auth/security-check";
import { errorSlot } from "@/components/auth/auth-errors";
import { FormError } from "@/components/forms/form-error";
import { checkEmail, useFieldCheck } from "@/components/forms/field-check";
import type { CaptchaConfig } from "@/lib/auth/captcha";
import type { AuthPreview } from "@/app/(auth)/auth/login/login-form";
import type { AuthState } from "@/app/(site)/auth/actions";
import type { CodePreview } from "@/lib/auth/otp";

/**
 * The reset-request form (client). AUTH-1 2b-2: page.tsx evaluates the Turnstile flag and passes the site key.
 * AUTH-HARDEN-1 (owner, 2026-12-21): the security slot sits above the button ("Send code"; EMAIL-OTP, was "Send reset
 * link"), the check starts on the first touch, and a device that cannot pass it is offered "Sign in with Google instead" (a link to the sign-in page, only
 * while Google sign-in is on: `googleOn`).
 */
export function ForgotPasswordForm({ captcha = null, googleOn = false, preview }: { captcha?: CaptchaConfig; googleOn?: boolean; preview?: AuthPreview & { code?: CodePreview } }) {
  const [actionState, formAction, isPending] = useActionState(forgotPasswordAction, null);
  const state = preview?.state ?? actionState;
  const gate = useCaptchaGate(!!captcha);
  // FORM-VALIDATION-STYLE: our messages, never the browser tooltip (the form is noValidate)
  const fields = useFieldCheck({ email: checkEmail });
  const phase = preview?.security ?? gate.phase;
  const interactive = preview?.interactive ?? gate.interactive;
  const slot = state?.error ? errorSlot(state.code) : null;
  const showSecurityCard = !interactive && (phase === "failed" || slot === "captcha");
  const emailRef = useRef<HTMLInputElement>(null);
  // EMAIL-OTP (owner 24 Dec 2026): reset by the same code screen; the raw address (what the action sent) stays in memory only, "Change it" dismisses this answer
  const sentTo = useRef(preview?.code?.email ?? "");
  const [dismissed, setDismissed] = useState<AuthState | null>(null);
  const codeWanted = state?.code === "check-email" && state !== dismissed;
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!state?.error) return;
    if (slot === "email") emailRef.current?.focus();
    else if (slot === "form") alertRef.current?.focus();
  }, [state, slot]);

  if (codeWanted) {
    // the same screen whether or not the address has an account (Supabase sends no code to an unknown one)
    return (
      <Suspense>
        <LazyCodeScreen kind="recovery" email={sentTo.current} captcha={captcha} onChangeEmail={() => setDismissed(state)} preview={preview?.code} />
      </Suspense>
    );
  }

  return (
    <>
      <AuthHeading title="Forgot your password?" sub="Enter your email and we'll send you a 6-digit code." />
      <form action={formAction} onSubmit={(e) => fields.guard(e, gate.guard)} onSubmitCapture={() => (sentTo.current = emailRef.current!.value)} onFocus={gate.start} onFocusCapture={loadCodeScreen} onBlur={fields.onBlur} onChange={fields.onChange} noValidate className="flex flex-col gap-4" data-auth-form="forgot">
        <AuthInput ref={emailRef} id="forgot-email" label="Email" name="email" type="email" inputMode="email" autoComplete="email" defaultValue={sentTo.current} required error={fields.errors.email || (slot === "email" ? state?.error : null)} errorCode={fields.errors.email ? null : state?.code} />
        {slot === "form" && (
          <FormError ref={alertRef} id="forgot-error" code={state?.code ?? ""}>
            {state?.error}
          </FormError>
        )}
        {(captcha || showSecurityCard) && (
          <SecuritySlot
            interactive={interactive}
            card={
              showSecurityCard && (
                <SecurityCheckCard
                  onRetry={gate.retry}
                  code={slot === "captcha" ? state?.code : undefined}
                  errorCode={preview?.errorCode ?? gate.errorCode}
                  fallback={googleOn ? { label: "Sign in with Google instead", href: "/auth/login" } : undefined}
                />
              )
            }
          >
            {captcha && <TurnstileWidget siteKey={captcha.siteKey} action="forgot-password" resetKey={state} onToken={gate.onToken} onStatus={gate.onStatus} onInteractive={gate.onInteractive} onError={gate.onError} controlsRef={gate.controlsRef} />}
          </SecuritySlot>
        )}
        <button type="submit" className={PRIMARY_BUTTON_CLASS} aria-busy={isPending} data-auth-submit="">
          {isPending ? "Sending…" : "Send code"}
        </button>
        {phase === "waiting" && !interactive && <SecurityWaiting />}
        {captcha && <CloudflareLine />}
      </form>
      <p className="flex flex-wrap items-center justify-center gap-x-1 text-body-sm text-cl-slate">
        Remembered it?
        <Link href="/auth/login" className="focus-ring inline-flex min-h-12 items-center font-semibold text-cl-blue-text underline-offset-2 hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
