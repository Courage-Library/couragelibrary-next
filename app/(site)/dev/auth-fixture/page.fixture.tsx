import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/app/(auth)/auth/login/login-form";
import { SignupForm } from "@/app/(auth)/auth/signup/signup-form";
import { ForgotPasswordForm } from "@/app/(auth)/auth/forgot-password/forgot-password-form";
import { UpdatePasswordForm } from "@/app/(auth)/auth/update-password/update-password-form";
import { AUTH_ERRORS } from "@/lib/auth/messages";

/**
 * AUTH-UX-1 test fixture: the REAL auth forms in THE auth layout, in fixed states, for the local page checks and
 * screenshots (scripts/live/test_auth_ux1_pages.cjs) — WITHOUT any sign-in or sign-up. Safety (no production data, ever):
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build;
 *     and a 404 on a production deployment anyway (defence in depth)
 *   - nothing is submitted: the states come from the forms' fixture-only `preview` prop; the Turnstile key is Cloudflare's
 *     PUBLIC always-pass TEST key and the Google client id is a fake value (the page test blocks both providers' requests)
 * ?view= login-error | login-security | signup | signup-consent | forgot | reset
 *        DESIGN-V2-1 P2 (form errors, option B): login-network | signup-error | forgot-error | reset-error | reset-expired
 * AUTH-HARDEN-1 (owner screens 1–4, 2026-12-21):
 *   login-interactive  Cloudflare's PUBLIC "forces an interactive challenge" TEST key: touch the form → the real tick box
 *   login-tick         the same state from the preview prop (no Cloudflare request — for offline / blocked runs)
 *   login-card | signup-card | forgot-card   the failed check with a Turnstile error code and the way around it
 *   signup-leaked | reset-leaked | reset-reauth   the new password messages
 * EMAIL-OTP (owner 24 Dec 2026): the "Enter the code" screen after the form, for a reserved example address
 *   signup-code (resend count-down) | signup-code-wrong | signup-code-expired | forgot-code (resend ready)
 *   signup-code-too-many (OTP-ATTEMPT-LIMIT: 5 tries used, resend ready) | forgot-code-too-many (5 tries used, count-down)
 */
export const dynamic = "force-dynamic";

const TEST_CAPTCHA = { siteKey: "1x00000000000000000000AA" }; // Cloudflare's public always-pass TEST site key
const TEST_CAPTCHA_INTERACTIVE = { siteKey: "3x00000000000000000000FF" }; // Cloudflare's public forced-interactive TEST key
const TEST_ERROR_CODE = "600010"; // a Cloudflare client error code ("challenge failed"), for the card's support line
const CODE_SENT = { state: { code: "check-email" as const } };
const CODE_EMAIL = "student@example.com"; // reserved example domain: never a real inbox
const FAKE_GOOGLE = { clientId: "fixture-client-id.apps.googleusercontent.com", nonceHash: "0".repeat(64) };

export default async function AuthFixturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const view = (await searchParams).view;
  let body: React.ReactNode;
  switch (view) {
    case "login-error":
      body = <LoginForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} signupOpen preview={{ state: { error: AUTH_ERRORS["invalid-credentials"], code: "invalid-credentials" } }} />;
      break;
    case "login-network":
      body = <LoginForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} signupOpen preview={{ state: { error: AUTH_ERRORS.generic, code: "generic" } }} />;
      break;
    case "signup-error":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ state: { error: AUTH_ERRORS["weak-password"], code: "weak-password" } }} />;
      break;
    case "forgot-error":
      body = <ForgotPasswordForm captcha={TEST_CAPTCHA} preview={{ state: { error: AUTH_ERRORS["rate-limited"], code: "rate-limited" } }} />;
      break;
    case "reset-error":
      body = <UpdatePasswordForm preview={{ state: { error: AUTH_ERRORS["password-mismatch"], code: "password-mismatch" } }} />;
      break;
    case "reset-expired":
      body = <UpdatePasswordForm preview={{ state: { error: AUTH_ERRORS["session-missing"], code: "session-missing" } }} />;
      break;
    case "login-security":
      body = <LoginForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} signupOpen preview={{ security: "failed" }} />;
      break;
    case "signup":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} />;
      break;
    case "signup-consent":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ consentError: true }} />;
      break;
    case "forgot":
      body = <ForgotPasswordForm captcha={TEST_CAPTCHA} />;
      break;
    case "reset":
      body = <UpdatePasswordForm />;
      break;
    case "login-interactive":
      body = <LoginForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA_INTERACTIVE} signupOpen />;
      break;
    case "login-tick":
      body = <LoginForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} signupOpen preview={{ interactive: true }} />;
      break;
    case "login-card":
      body = <LoginForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} signupOpen preview={{ security: "failed", errorCode: TEST_ERROR_CODE }} />;
      break;
    case "signup-card":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ security: "failed", errorCode: TEST_ERROR_CODE }} />;
      break;
    case "forgot-card":
      body = <ForgotPasswordForm captcha={TEST_CAPTCHA} googleOn preview={{ security: "failed", errorCode: TEST_ERROR_CODE }} />;
      break;
    case "signup-leaked":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ state: { error: AUTH_ERRORS["leaked-password"], code: "leaked-password" } }} />;
      break;
    case "reset-leaked":
      body = <UpdatePasswordForm preview={{ state: { error: AUTH_ERRORS["leaked-password"], code: "leaked-password" } }} />;
      break;
    case "reset-reauth":
      body = <UpdatePasswordForm preview={{ state: { error: AUTH_ERRORS["reauth-needed"], code: "reauth-needed" } }} />;
      break;
    case "signup-code":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ ...CODE_SENT, code: { email: CODE_EMAIL, digits: "4829", secondsLeft: 42 } }} />;
      break;
    case "signup-code-wrong":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ ...CODE_SENT, code: { email: CODE_EMAIL, digits: "482913", error: "wrong", secondsLeft: 17 } }} />;
      break;
    case "signup-code-expired":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ ...CODE_SENT, code: { email: CODE_EMAIL, digits: "482913", error: "expired", secondsLeft: 0 } }} />;
      break;
    case "signup-code-too-many":
      body = <SignupForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} preview={{ ...CODE_SENT, code: { email: CODE_EMAIL, digits: "482913", error: "too-many-tries", secondsLeft: 0 } }} />;
      break;
    case "forgot-code-too-many":
      body = <ForgotPasswordForm captcha={TEST_CAPTCHA} preview={{ ...CODE_SENT, code: { email: CODE_EMAIL, digits: "482913", error: "too-many-tries", secondsLeft: 23 } }} />;
      break;
    case "forgot-code":
      body = <ForgotPasswordForm captcha={TEST_CAPTCHA} preview={{ ...CODE_SENT, code: { email: CODE_EMAIL, secondsLeft: 0 } }} />;
      break;
    default:
      body = <LoginForm google={FAKE_GOOGLE} captcha={TEST_CAPTCHA} signupOpen />;
  }
  return (
    <AuthShell earlyAccess>
      <Suspense fallback={null}>{body}</Suspense>
    </AuthShell>
  );
}
