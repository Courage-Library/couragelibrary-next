import { ForgotPasswordForm } from "./forgot-password-form";
import { isCaptchaEnabled, turnstileSiteKey } from "@/lib/auth/captcha";
import { isGoogleSignInEnabled } from "@/lib/auth/google-flag";
import { paywallSwitchForDisplay } from "@/lib/access/policy";
import { AuthShell } from "@/components/auth/auth-shell";
import { redirectIfSignedIn } from "@/lib/auth/signed-out-only-server";

/**
 * Password-reset request page. AUTH-1 2b-2: a server page so the Turnstile flag is evaluated on the server; flag on →
 * the public site key goes to the form (widget + token), flag off → no Turnstile script, widget or request.
 * AUTH-UX-1: inside THE auth layout.
 * AUTH-HARDEN-1: the Google flag (a boolean only) decides whether a failed check offers "Sign in with Google instead".
 */
export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // AUTH-SIGNED-IN-REDIRECT: a signed-in visitor goes to the safe `next` or /dashboard (behind the middleware's 307)
  await redirectIfSignedIn((await props?.searchParams)?.next);
  const paywall = await paywallSwitchForDisplay();
  return (
    <AuthShell earlyAccess={paywall === "off"}>
      <ForgotPasswordForm captcha={isCaptchaEnabled() ? { siteKey: turnstileSiteKey() as string } : null} googleOn={isGoogleSignInEnabled()} />
    </AuthShell>
  );
}
