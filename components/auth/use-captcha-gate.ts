"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CAPTCHA_FIELD } from "@/lib/auth/captcha";
import type { CaptchaStatus, TurnstileControls } from "@/components/auth/turnstile-widget";

/** AUTH-UX-1 (owner decision 4): how long a submit waits for the Turnstile token before the "Quick security check" card */
export const CAPTCHA_WAIT_MS = 8000;

/**
 * AUTH-UX-1 (owner decision 4) — the submit button stays ENABLED. On submit without a Turnstile token: "Finishing
 * security check…" (aria-live), wait up to CAPTCHA_WAIT_MS for the token, then submit; if none arrives, or the check
 * errors meanwhile → the "Quick security check" card. With the flag off it does nothing (every submit passes). The
 * token is only ever written into the form's hidden field — never shown or logged.
 * AUTH-HARDEN-1 (owner, 2026-12-21):
 *   - `start` runs the check on the FIRST TOUCH of the form (the forms call it on focus); a submit starts it too
 *   - while Cloudflare shows its own tick box (`interactive`) the form WAITS for the tick: no timer, no card, and the
 *     card's "Try again" cannot reset a box the visitor is about to tick; the token submits the held form by itself
 *   - only a real error (or a server captcha refusal) brings the card; `errorCode` is Cloudflare's code for support
 */
export function useCaptchaGate(enabled: boolean) {
  const token = useRef<string | null>(null);
  const status = useRef<CaptchaStatus>("pending");
  const interactiveNow = useRef(false);
  const waitingForm = useRef<HTMLFormElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controlsRef = useRef<TurnstileControls | null>(null);
  const [phase, setPhase] = useState<"idle" | "waiting" | "failed">("idle");
  const [interactive, setInteractive] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const stopWaiting = useCallback(() => {
    clearTimer();
    waitingForm.current = null;
  }, [clearTimer]);
  useEffect(() => stopWaiting, [stopWaiting]);

  /** the wait for a token that never came: the card — but never while Cloudflare's box waits for the visitor */
  const armTimer = useCallback(() => {
    clearTimer();
    timer.current = setTimeout(() => {
      if (!waitingForm.current || interactiveNow.current) return;
      stopWaiting();
      setPhase("failed");
    }, CAPTCHA_WAIT_MS);
  }, [clearTimer, stopWaiting]);

  const submitNow = useCallback((form: HTMLFormElement, t: string) => {
    const field = form.elements.namedItem(CAPTCHA_FIELD);
    if (field instanceof HTMLInputElement) field.value = t;
    form.requestSubmit();
  }, []);

  /** first touch of the form (focus inside it): run the check now, so the token is ready by the time of the submit */
  const start = useCallback(() => {
    if (enabled) controlsRef.current?.start();
  }, [enabled]);

  const onToken = useCallback(
    (t: string | null) => {
      token.current = t;
      const form = waitingForm.current;
      if (t && form) {
        stopWaiting();
        setPhase("idle");
        submitNow(form, t);
      }
    },
    [stopWaiting, submitNow],
  );

  const onStatus = useCallback(
    (s: CaptchaStatus) => {
      status.current = s;
      if (s === "error" && waitingForm.current) {
        stopWaiting();
        setPhase("failed");
      }
    },
    [stopWaiting],
  );

  const onInteractive = useCallback(
    (on: boolean) => {
      interactiveNow.current = on;
      setInteractive(on);
      if (on) {
        // Cloudflare asks the visitor: wait for the tick (a held submit goes through when the token arrives)
        clearTimer();
        setPhase((p) => (p === "failed" ? "idle" : p));
      } else if (waitingForm.current && !token.current) {
        armTimer();
      }
    },
    [clearTimer, armTimer],
  );

  const onError = useCallback((code: string | null) => setErrorCode(code), []);

  /** call first in the form's onSubmit: true = let the submit go on; false = it was held (waiting / failed) */
  const guard = useCallback(
    (e: FormEvent<HTMLFormElement>): boolean => {
      if (!enabled || token.current) return true;
      e.preventDefault();
      if (status.current === "error") {
        setPhase("failed");
        return false;
      }
      controlsRef.current?.start();
      stopWaiting();
      waitingForm.current = e.currentTarget;
      setPhase("waiting");
      if (!interactiveNow.current) armTimer();
      return false;
    },
    [enabled, stopWaiting, armTimer],
  );

  /** the card's "Try again": a fresh check (turnstile.reset + execute); never while Cloudflare's box is up */
  const retry = useCallback(() => {
    if (interactiveNow.current) return;
    stopWaiting();
    token.current = null;
    status.current = "pending";
    setErrorCode(null);
    setPhase("idle");
    controlsRef.current?.reset();
  }, [stopWaiting]);

  return { phase, interactive, errorCode, guard, retry, start, onToken, onStatus, onInteractive, onError, controlsRef };
}
