"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import Script from "next/script";
import { CAPTCHA_FIELD, TURNSTILE_SCRIPT_SRC } from "@/lib/auth/captcha";
import { reportScriptBlocked } from "@/components/auth/script-blocks";

/** AUTH-UX-1: what the form needs to know about the check (never the token itself in the UI) */
export type CaptchaStatus = "pending" | "ready" | "error" | "expired";

/** AUTH-HARDEN-1: what the form's gate may do to the widget */
export type TurnstileControls = {
  /** run the check now (first touch of the form, or a submit without a token); safe to call again */
  start: () => void;
  /** throw the current check away and run a fresh one (only after an error — never while Cloudflare's box is up) */
  reset: () => void;
};

/**
 * AUTH-1 2b-2: Cloudflare Turnstile widget (explicit render, no npm package). Rendered ONLY when the server-evaluated
 * flag is on (the page passes the public site key), so with the flag off there is no script, no widget and no request
 * to Cloudflare. The token travels in a hidden "captchaToken" field of the surrounding form. Supabase verifies it; it is
 * never logged here. Tokens are single use: whenever `resetKey` changes (a form submit came back) the widget is reset
 * and the token cleared, so the next attempt gets a fresh one.
 * AUTH-UX-1 (spec §3.6, owner decision 4): appearance "interaction-only" — the widget is visible ONLY when Cloudflare
 * needs the visitor; no space is reserved otherwise.
 * AUTH-HARDEN-1 (owner decisions 1 + 3, 2026-12-21):
 *   - the slot sits ABOVE the submit button (the forms place it), so Cloudflare's tick box is in view when it appears
 *   - execution "execute": the check starts on the FIRST TOUCH of the form (controls.start), not on page load — no
 *     challenge for crawlers, link previews or visitors who only look
 *   - Cloudflare's box being up is reported (`onInteractive`), so the form waits for the tick instead of showing its
 *     own card on top; a timed-out box refreshes itself (Cloudflare's refresh-timeout "auto"), so a timeout is NOT a
 *     failure; an expired token refreshes itself too (refresh-expired "auto")
 *   - the Turnstile error code goes to `onError` (shown on the card for support; it identifies no one)
 */
export function TurnstileWidget({
  siteKey,
  action,
  resetKey,
  onToken,
  onStatus,
  onInteractive,
  onError,
  controlsRef,
}: {
  siteKey: string;
  action: "login" | "signup" | "forgot-password";
  resetKey?: unknown;
  onToken?: (token: string | null) => void;
  onStatus?: (status: CaptchaStatus) => void;
  onInteractive?: (interactive: boolean) => void;
  onError?: (code: string | null) => void;
  controlsRef?: MutableRefObject<TurnstileControls | null>;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);
  /** start() was asked for (possibly before the script loaded): run the check as soon as the widget exists */
  const wanted = useRef(false);
  /** the check is running / has run since the last reset */
  const running = useRef(false);
  /** RESIL-ACCESS R21: Cloudflare's script did not load (ad-blocker, VPN, a school / office filter) — no widget exists */
  const scriptFailed = useRef(false);
  const [token, setToken] = useState("");
  const [interactive, setInteractive] = useState(false);
  const cb = useRef({ onToken, onStatus, onInteractive, onError });
  useEffect(() => {
    cb.current = { onToken, onStatus, onInteractive, onError };
  }, [onToken, onStatus, onInteractive, onError]);

  const update = useCallback((value: string, s: CaptchaStatus) => {
    setToken(value);
    cb.current.onToken?.(value || null);
    cb.current.onStatus?.(s);
  }, []);
  const showBox = useCallback((on: boolean) => {
    setInteractive(on);
    cb.current.onInteractive?.(on);
  }, []);

  const execute = useCallback(() => {
    const ts = window.turnstile;
    if (!ts || widgetId.current === undefined || running.current) return;
    running.current = true;
    cb.current.onStatus?.("pending");
    ts.execute(widgetId.current);
  }, []);

  const setUp = useCallback(() => {
    const ts = window.turnstile;
    if (!ts || !slot.current || widgetId.current !== undefined) return;
    widgetId.current = ts.render(slot.current, {
      sitekey: siteKey,
      action,
      "response-field": false,
      size: "flexible",
      theme: "light",
      appearance: "interaction-only",
      execution: "execute",
      callback: (t) => {
        showBox(false);
        cb.current.onError?.(null);
        update(t, "ready");
      },
      // the token ran out (300 s): Cloudflare fetches a fresh one by itself (refresh-expired "auto")
      "expired-callback": () => update("", "pending"),
      // the visitor did not tick in time: Cloudflare refreshes the box by itself (refresh-timeout "auto") — keep waiting
      "timeout-callback": () => update("", "pending"),
      "error-callback": (code) => {
        showBox(false);
        cb.current.onError?.(typeof code === "string" && /^[0-9a-z]{1,12}$/i.test(code) ? code : null);
        update("", "error");
      },
      "before-interactive-callback": () => showBox(true),
      "after-interactive-callback": () => showBox(false),
    });
    if (wanted.current) execute();
  }, [siteKey, action, update, showBox, execute]);

  /**
   * RESIL-ACCESS R21: the script failed to load. Before, nothing reported it: a submit waited 8 s for a token that could
   * never come and Retry reset a widget that did not exist. Now the check is "error" at once (the card shows on the next
   * submit, no wait) and the card says the check could not load on this network (script-blocks).
   */
  const scriptBlocked = useCallback(() => {
    scriptFailed.current = true;
    running.current = false;
    reportScriptBlocked("turnstile");
    showBox(false);
    cb.current.onError?.(null);
    update("", "error");
  }, [update, showBox]);

  /** RESIL-ACCESS R21: Retry after a failed load fetches the script again (a new element; a failed fetch is not cached) */
  const reloadScript = useCallback(() => {
    if (typeof document === "undefined") return;
    const el = document.createElement("script");
    el.src = TURNSTILE_SCRIPT_SRC;
    el.async = true;
    el.onload = () => {
      scriptFailed.current = false;
      setUp();
    };
    el.onerror = () => scriptBlocked();
    document.head.appendChild(el);
  }, [setUp, scriptBlocked]);

  const start = useCallback(() => {
    wanted.current = true;
    execute();
  }, [execute]);

  const reset = useCallback(() => {
    update("", "pending");
    showBox(false);
    cb.current.onError?.(null);
    running.current = false;
    // RESIL-ACCESS R21: no widget because the script never loaded — load it again (setUp runs the check if started)
    if (scriptFailed.current) {
      reloadScript();
      return;
    }
    if (widgetId.current !== undefined) window.turnstile?.reset(widgetId.current);
    // execution "execute": a reset widget waits for execute() again — re-run it only if the visitor had started
    if (wanted.current) execute();
  }, [update, showBox, execute, reloadScript]);

  useEffect(() => {
    if (controlsRef) controlsRef.current = { start, reset };
    return () => {
      if (controlsRef) controlsRef.current = null;
    };
  }, [controlsRef, start, reset]);

  // single use: after every submit result, reset the widget (fresh token) and drop the spent one
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    reset();
  }, [resetKey, reset]);

  useEffect(
    () => () => {
      if (widgetId.current !== undefined) window.turnstile?.remove(widgetId.current);
      widgetId.current = undefined;
    },
    [],
  );

  return (
    <div data-turnstile="" data-turnstile-interactive={interactive ? "" : undefined} className={interactive ? "flex min-h-[65px] w-full justify-center" : "flex w-full justify-center"}>
      <Script src={TURNSTILE_SCRIPT_SRC} strategy="afterInteractive" onReady={setUp} onError={scriptBlocked} />
      <div ref={slot} className="w-full" />
      <input type="hidden" name={CAPTCHA_FIELD} value={token} />
    </div>
  );
}
