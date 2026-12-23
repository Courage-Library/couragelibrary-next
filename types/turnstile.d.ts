/**
 * AUTH-1 2b-2 (#44 no new dependencies): the minimal subset of the Cloudflare Turnstile client API
 * (https://challenges.cloudflare.com/turnstile/v0/api.js, explicit render) used by components/auth/turnstile-widget.tsx.
 */
interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  /** AUTH-HARDEN-1: Cloudflare passes the error code (e.g. "600010") */
  "error-callback"?: (code?: string) => boolean | void;
  "timeout-callback"?: () => void;
  "response-field"?: boolean;
  theme?: "auto" | "light" | "dark";
  size?: "normal" | "flexible" | "compact";
  appearance?: "always" | "execute" | "interaction-only";
  /** AUTH-HARDEN-1: "execute" = the challenge runs only when turnstile.execute() is called (first touch of the form) */
  execution?: "render" | "execute";
  /** AUTH-UX-1: interaction-only — the widget is about to show / has finished the visitor interaction */
  "before-interactive-callback"?: () => void;
  "after-interactive-callback"?: () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement | string, options: TurnstileRenderOptions) => string | undefined;
  /** AUTH-HARDEN-1: run the challenge of a widget rendered with execution "execute" */
  execute: (widgetId?: string | HTMLElement) => void;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

interface Window {
  turnstile?: TurnstileApi;
}
