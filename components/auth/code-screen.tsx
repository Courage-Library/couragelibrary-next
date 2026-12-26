"use client";

import { useActionState, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { verifyCodeAction, resendCodeAction } from "@/app/(site)/auth/otp-actions";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { useCaptchaGate } from "@/components/auth/use-captcha-gate";
import { AuthHeading, PRIMARY_BUTTON_CLASS } from "@/components/auth/auth-ui-base";
import { FIELD_ERROR_CLASS, FieldError } from "@/components/forms/form-error";
import { leaveForSignedIn } from "@/lib/auth/full-redirect";
import { MAIL_LINKS, OTP_LENGTH, OTP_RESEND_SECONDS, OTP_TEXT, applyBackspace, applyTyping, maskEmail, type CodePreview, type OtpKind } from "@/lib/auth/otp";
import type { CaptchaConfig } from "@/lib/auth/captcha";

/** one digit box: the auth field's look (FIELD_CLASS tokens), red with the error (FIELD_ERROR_CLASS), red while focused too */
const BOX_CLASS =
  "h-14 w-11 rounded-xl border bg-cl-white text-center text-h3 font-semibold text-cl-charcoal outline-none transition-[border-color,box-shadow] focus:border-cl-blue focus:ring-4 focus:ring-cl-blue-tint aria-invalid:focus:border-cl-red aria-invalid:focus:ring-cl-red-tint";
const BOX_OK = "border-cl-line-2";
const LINK_CLASS = "focus-ring inline-flex min-h-12 items-center font-semibold text-cl-blue-text underline-offset-2 hover:underline";
const systemNow = () => Date.now();
const QUIET_BUTTON_CLASS =
  "focus-ring inline-flex min-h-12 items-center font-semibold text-cl-blue-text underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-cl-slate";

/**
 * EMAIL-OTP (owner 24 Dec 2026): "Enter the code" on the sign-up and reset pages, after the form (same page, no
 * navigation, no e-mail or code in the URL). Six boxes (numeric keyboard, paste, one-time-code autofill), the masked
 * e-mail, the 10-minute expiry, "Send a new code" at 60 s then every 60 s (with the security check), "Wrong e-mail?
 * Change it", Gmail / Outlook links and the spam tip. The same screen for every address: "Already have an account? Sign
 * in · Forgot password" is always there (Supabase sends no code to an address that already has an account). Errors in
 * style B under the boxes; the boxes turn red and focus goes to the first one.
 */
export default CodeScreen;

export function CodeScreen({
  kind,
  email,
  captcha = null,
  onChangeEmail,
  now = systemNow,
  preview,
}: {
  kind: OtpKind;
  email: string;
  captcha?: CaptchaConfig;
  onChangeEmail: () => void;
  now?: () => number;
  preview?: Omit<CodePreview, "email">;
}) {
  const [verifyState, verifyAction, verifying] = useActionState(verifyCodeAction, null);
  const [resendState, resendAction, resending] = useActionState(resendCodeAction, null);
  const [sentAt, setSentAt] = useState(() => now());
  const [digits, setDigits] = useState(preview?.digits ?? "");
  const [incomplete, setIncomplete] = useState(false);
  const [tick, setTick] = useState(() => now());
  const gate = useCaptchaGate(!!captcha);
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  const formRef = useRef<HTMLFormElement>(null);
  // the code as typed so far, read and written at once by every keystroke (state lags fast typing / autofill)
  const live = useRef(digits);
  const put = (next: string) => {
    live.current = next;
    setDigits(next);
  };
  // the preview's digits count as sent: a fixture never submits
  const submitted = useRef(preview?.digits ?? "");
  // style B: the error goes as soon as the student changes the code, and comes back with the next answer
  const [edited, setEdited] = useState(false);

  // a new code replaces the old one: new expiry and resend clock, empty boxes
  useEffect(() => {
    if (resendState?.code !== "resent" || !resendState.sentAt) return;
    setSentAt(resendState.sentAt);
    put("");
    submitted.current = "";
    boxes.current[0]?.focus();
  }, [resendState]);
  useEffect(() => {
    if (verifyState?.code === "signed-in") return leaveForSignedIn(verifyState.to);
    setEdited(false);
    if (verifyState?.error) boxes.current[0]?.focus();
  }, [verifyState]);
  // all six in → check at once, once per value, after the hidden token field shows them
  useEffect(() => {
    if (digits.length !== OTP_LENGTH || submitted.current === digits) return;
    submitted.current = digits;
    formRef.current?.requestSubmit();
  }, [digits]);
  useEffect(() => {
    const t = setInterval(() => setTick(now()), 1000);
    return () => clearInterval(t);
  }, [now]);

  const waited = Math.floor((tick - sentAt) / 1000);
  const secondsLeft = preview?.secondsLeft ?? Math.max(0, OTP_RESEND_SECONDS - waited);
  const errorCode = preview?.error ?? (!edited && verifyState?.error && verifyState.code !== "signed-in" ? verifyState.code : undefined);
  const resendError = resendState?.error && resendState.code !== "resent" ? resendState.error : null;
  const message = incomplete ? OTP_TEXT.errors.incomplete : errorCode ? OTP_TEXT.errors[errorCode as keyof typeof OTP_TEXT.errors] : null;
  const expired = errorCode === "expired";

  const setFrom = (index: number, raw: string) => {
    const { digits: next, focus } = applyTyping(live.current, index, raw);
    setIncomplete(false);
    setEdited(true);
    put(next);
    boxes.current[focus]?.focus();
  };
  const onKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    const back = e.key === "Backspace" ? applyBackspace(live.current, index) : null;
    if (back) {
      e.preventDefault();
      setEdited(true);
      put(back.digits);
      boxes.current[back.focus]?.focus();
    } else if (e.key === "ArrowLeft" && index > 0) boxes.current[index - 1]?.focus();
    else if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) boxes.current[index + 1]?.focus();
  };
  const onPaste = (index: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    setFrom(index, e.clipboardData.getData("text"));
  };

  return (
    <>
      <AuthHeading title={OTP_TEXT.title} sub={`${OTP_TEXT.sent(maskEmail(email))} ${OTP_TEXT.expiry}`} />
      <form
        ref={formRef}
        action={verifyAction}
        noValidate
        onSubmit={(e) => {
          if (digits.length !== OTP_LENGTH) {
            e.preventDefault();
            setIncomplete(true);
            boxes.current[Math.min(digits.length, OTP_LENGTH - 1)]?.focus();
          }
        }}
        className="flex flex-col gap-4"
        data-auth-form="otp"
        data-otp-kind={kind}
      >
        <input type="hidden" name="email" value={email} />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="sentAt" value={String(sentAt)} />
        <input type="hidden" name="token" value={digits} />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">6-digit code</legend>
          <div className="flex justify-between gap-2" role="group" aria-describedby={message ? "otp-error" : "otp-help"}>
            {Array.from({ length: OTP_LENGTH }, (_, i) => (
              <input
                key={i}
                ref={(el) => {
                  boxes.current[i] = el;
                }}
                className={`${BOX_CLASS} ${message ? FIELD_ERROR_CLASS : BOX_OK}`}
                value={digits[i] ?? ""}
                onChange={(e) => setFrom(i, e.target.value)}
                onKeyDown={(e) => onKeyDown(i, e)}
                onPaste={(e) => onPaste(i, e)}
                onFocus={(e) => (i > live.current.length ? boxes.current[live.current.length]?.focus() : e.target.select())}
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete={i === 0 ? "one-time-code" : "off"}
                autoFocus={i === 0}
                aria-label={`Digit ${i + 1} of ${OTP_LENGTH}`}
                aria-invalid={message ? true : undefined}
                aria-describedby={message ? "otp-error" : "otp-help"}
                data-otp-box={i}
              />
            ))}
          </div>
          {message ? (
            <FieldError id="otp-error" code={incomplete ? "otp-incomplete" : `otp-${errorCode}`}>
              {message}
            </FieldError>
          ) : (
            <p id="otp-help" className="sr-only">
              {OTP_TEXT.expiry}
            </p>
          )}
        </fieldset>
        <button type="submit" className={PRIMARY_BUTTON_CLASS} aria-busy={verifying} data-auth-submit="">
          {verifying ? OTP_TEXT.checking : OTP_TEXT.submit}
        </button>
      </form>

      <form
        action={resendAction}
        noValidate
        onSubmit={(e) => gate.guard(e)}
        onFocus={gate.start}
        className="flex flex-col items-center"
        data-otp-resend=""
      >
        <input type="hidden" name="email" value={email} />
        <input type="hidden" name="kind" value={kind} />
        {captcha && (
          <TurnstileWidget
            siteKey={captcha.siteKey}
            action={kind === "signup" ? "signup" : "forgot-password"}
            resetKey={resendState}
            onToken={gate.onToken}
            onStatus={gate.onStatus}
            onInteractive={gate.onInteractive}
            onError={gate.onError}
            controlsRef={gate.controlsRef}
          />
        )}
        <button type="submit" className={QUIET_BUTTON_CLASS} disabled={(secondsLeft > 0 && !expired) || resending} data-otp-resend-button="">
          {resending ? OTP_TEXT.resending : secondsLeft > 0 && !expired ? OTP_TEXT.resendIn(secondsLeft) : OTP_TEXT.resend}
        </button>
        <p role="status" className="text-center text-body-sm text-cl-slate" data-otp-resend-status="">
          {resendError ?? (resendState?.code === "resent" ? OTP_TEXT.resent : "")}
        </p>
      </form>

      <div className="flex flex-col items-center gap-1 text-body-sm text-cl-slate">
        <p className="flex flex-wrap justify-center gap-x-4">
          <a href={MAIL_LINKS.gmail} target="_blank" rel="noopener noreferrer" className={LINK_CLASS} data-otp-mail="gmail">
            {OTP_TEXT.openGmail}
          </a>
          <a href={MAIL_LINKS.outlook} target="_blank" rel="noopener noreferrer" className={LINK_CLASS} data-otp-mail="outlook">
            {OTP_TEXT.openOutlook}
          </a>
        </p>
        <p className="text-center">{OTP_TEXT.spam}</p>
        <button type="button" onClick={onChangeEmail} className={QUIET_BUTTON_CLASS} data-otp-change-email="">
          {OTP_TEXT.changeEmail}
        </button>
        <p className="flex flex-wrap items-center justify-center gap-x-1">
          {OTP_TEXT.haveAccount}
          <Link href="/auth/login" className={LINK_CLASS}>
            Sign in
          </Link>
          ·
          <Link href="/auth/forgot-password" className={LINK_CLASS}>
            Forgot password
          </Link>
        </p>
      </div>
    </>
  );
}
