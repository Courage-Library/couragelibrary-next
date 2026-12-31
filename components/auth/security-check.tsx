"use client";

/**
 * AUTH-HARDEN-1-CAPTCHA (owner, 2026-12-21): the security-check pieces of the three Turnstile forms (sign-in, sign-up,
 * forgot-password), in their own client module so pages without Turnstile (update-password, confirm-age, the admin MFA
 * panel) do not load them (ROUTE-JS-BUDGET: auth-ui.tsx is shared by every auth page).
 */
import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { useScriptBlocks } from "@/components/auth/script-blocks";

/** spec §3.6: the small line under the submit button (only while Turnstile is on) */
export function CloudflareLine() {
  return (
    <p className="flex items-center justify-center gap-1.5 text-caption text-cl-slate" data-cloudflare-line="">
      <Icon icon={ShieldCheck} size={14} className="shrink-0" />
      Protected by Cloudflare
    </p>
  );
}

/** owner decision 4: shown while a submit waits for the Turnstile token */
export function SecurityWaiting() {
  return (
    <p role="status" aria-live="polite" className="text-center text-body-sm text-cl-slate" data-security-waiting="">
      Finishing security check…
    </p>
  );
}

/** AUTH-HARDEN-1 (owner decision 1): Cloudflare shows its own tick box (right below this line, above the submit button) */
export function SecurityTickHint() {
  return (
    <p role="status" aria-live="polite" className="text-center text-body-sm font-semibold text-cl-charcoal" data-security-tick="">
      Tick the box below to continue.
    </p>
  );
}

/** AUTH-HARDEN-1: the way around a check this device cannot pass — Google on sign-in / sign-up, a link elsewhere */
export type SecurityFallback = { label: string; onClick: () => void; href?: undefined } | { label: string; href: string; onClick?: undefined };

const SECONDARY_BUTTON_CLASS =
  "focus-ring inline-flex min-h-12 items-center rounded-control border border-cl-blue px-5 text-body-sm font-semibold text-cl-blue-text hover:bg-cl-blue-tint";

/**
 * spec §3.8: the check failed or never finished — "Try again" runs a fresh one (turnstile.reset + execute).
 * SEC1D fix (owner, 2026-11-24): when the SERVER returned the captcha code (captcha-failed / captcha-required), the card
 * carries it as data-auth-error="<code>" — the same fixed code FormError carries, so gates can read it. A client-only
 * failure (the widget never finished) has no server code and no attribute.
 * AUTH-HARDEN-1 (owner, 2026-12-21): never shown while Cloudflare's own tick box is up (the gate waits for the tick);
 * offers a way around the check (`fallback`: "Continue with Google instead") and shows Cloudflare's error code for
 * support (a number that identifies no one).
 */
export function SecurityCheckCard({ onRetry, code, errorCode, fallback }: { onRetry: () => void; code?: string; errorCode?: string | null; fallback?: SecurityFallback }) {
  // RESIL-ACCESS R21: Cloudflare's script could not load on this network → say so; after a failed reload, "Reload page";
  // and when Google could not load either, no "Continue with Google instead" (it cannot work) but honest next steps
  const blocks = useScriptBlocks();
  const scriptBlocked = blocks.turnstile > 0;
  const way = fallback && !(blocks.google && fallback.onClick) ? fallback : undefined;
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-xl border border-cl-line-2 bg-cl-cloud px-4 py-3.5" data-security-check="" data-auth-error={code || undefined}>
      <p className="text-body-sm font-semibold text-cl-charcoal">Quick security check</p>
      <p className="text-body-sm text-cl-slate" data-security-blocked={scriptBlocked ? "" : undefined}>
        {scriptBlocked ? <>The security check couldn&apos;t load on this network.</> : <>We couldn&apos;t finish the security check on this device.</>}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {blocks.turnstile > 1 ? (
          <button type="button" onClick={() => window.location.reload()} className={SECONDARY_BUTTON_CLASS} data-security-retry="" data-security-reload="">
            Reload page
          </button>
        ) : (
          <button type="button" onClick={onRetry} className={SECONDARY_BUTTON_CLASS} data-security-retry="">
            Try again
          </button>
        )}
        {way?.onClick && (
          <button type="button" onClick={way.onClick} className={SECONDARY_BUTTON_CLASS} data-security-fallback="">
            {way.label}
          </button>
        )}
        {way?.href && (
          <a href={way.href} className={SECONDARY_BUTTON_CLASS} data-security-fallback="">
            {way.label}
          </a>
        )}
      </div>
      <p className="text-caption text-cl-slate">
        {scriptBlocked ? "Turn off VPN or ad-blocker, or switch to mobile data." : "Try turning off VPN or ad-blocker."}
        {errorCode ? (
          <>
            {" "}
            <span data-turnstile-error={errorCode}>Error code {errorCode}</span>
          </>
        ) : null}
      </p>
    </div>
  );
}

/**
 * AUTH-HARDEN-1: the security slot of every auth form, ABOVE the submit button (owner decision 1): the tick line while
 * Cloudflare's box is up, the widget itself (`children`), and the card after a failure. One place, three forms.
 */
export function SecuritySlot({ interactive, card, children }: { interactive: boolean; card: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3" data-security-slot="">
      {interactive && <SecurityTickHint />}
      {children}
      {card}
    </div>
  );
}

/** AUTH-HARDEN-1: "Continue with Google instead" — bring the page's Google button into view and focus it */
export function focusGoogleButton() {
  const el = document.querySelector<HTMLElement>("[data-google-group]");
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus({ preventScroll: true });
}

/**
 * AUTH-HARDEN-1 (owner, 2026-12-23): Create account's "Continue with Google instead" obeys the consent box EXACTLY like
 * "Sign up with Google" (same `isTicked` / `onBlocked` as GoogleSignInButton's `consent`): unticked → the consent error and
 * focus on the box, Google is not brought up; ticked → the Google button. Sign-in has no consent (`consent` omitted).
 */
export function googleFallbackAction(consent?: { isTicked: () => boolean; onBlocked: () => void }) {
  return () => {
    if (consent && !consent.isTicked()) {
      consent.onBlocked();
      return;
    }
    focusGoogleButton();
  };
}
