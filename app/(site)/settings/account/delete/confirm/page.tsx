import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { googleConfig } from "@/lib/auth/google-config";
import { isCaptchaEnabled, turnstileSiteKey } from "@/lib/auth/captcha";
import { DELETE_ERRORS, DELETE_START_PATH, RESTORE_PATH, UNDERSTOOD_FIELD, isAccountDeletionEnabled, type DeleteErrorCode } from "@/lib/privacy/account-deletion";
import { deletionStatus } from "@/services/account-deletion.service";
import { AskTheOwner, DeletionScreen, QUIET_CLASS, TryAgain } from "@/components/privacy/deletion-ui";
import { DeleteConfirmForm } from "@/components/privacy/delete-confirm-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Confirm it's you", robots: { index: false, follow: false } };

/**
 * PRIVACY-1 Phase A, screen 3 (mockup 127): a fresh sign-in, then the request. Reached only with the tick from screen
 * 2 (?understood=1; otherwise back there). Google is offered only for an account with a Google sign-in (and the Google
 * flag on — the middleware minted this page's nonce); the password box only for an account with a password.
 */
export default async function DeleteConfirmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isAccountDeletionEnabled()) notFound();
  const sp = await searchParams;
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent(DELETE_START_PATH)}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent(DELETE_START_PATH)}`);
  if (sp[UNDERSTOOD_FIELD] !== "1") redirect(DELETE_START_PATH);

  const status = await deletionStatus(supabase);
  if (!status.ok) return <TryAgain />;
  if (status.pending) redirect(RESTORE_PATH);
  if (status.blocked) return <AskTheOwner />;

  const providers = new Set((session.user.identities ?? []).map((i) => i.provider));
  const hasPassword = providers.has("email") && !!session.user.email;
  const google = providers.has("google") ? await googleConfig() : null;
  const captcha = isCaptchaEnabled() ? { siteKey: turnstileSiteKey() as string } : null;
  const e = typeof sp.e === "string" && sp.e in DELETE_ERRORS ? (sp.e as DeleteErrorCode) : null;

  return (
    <DeletionScreen title="Confirm it's you" sub="Sign in again to delete your account." marker="confirm">
      {google || hasPassword ? (
        <DeleteConfirmForm google={google} captcha={captcha} hasPassword={hasPassword} initialError={e} />
      ) : (
        // no way to sign in again here (e.g. Google sign-in switched off for a Google-only account)
        <p className="text-body text-cl-slate" data-delete-no-method="">
          We can&apos;t check it&apos;s you right now. Please try again later.
        </p>
      )}
      <Link href="/settings/profile" className={QUIET_CLASS} data-keep-account="">
        Keep my account
      </Link>
    </DeletionScreen>
  );
}
