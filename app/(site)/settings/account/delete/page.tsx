import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { DELETE_START_PATH, RESTORE_PATH, isAccountDeletionEnabled } from "@/lib/privacy/account-deletion";
import { loadDeleteSummary } from "@/lib/privacy/account-deletion-server";
import { deletionStatus } from "@/services/account-deletion.service";
import { AskTheOwner, TryAgain } from "@/components/privacy/deletion-ui";
import { WhatHappensScreen } from "@/components/privacy/deletion-screens";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Delete your account?", robots: { index: false, follow: false } };

/**
 * PRIVACY-1 Phase A, screen 2 (mockup 127): "What happens" + one tick (the view: WhatHappensScreen). The tick travels
 * to the confirm screen as ?understood=1 (and is checked again there and in the database). Nothing is written here.
 */
export default async function DeleteAccountPage() {
  if (!isAccountDeletionEnabled()) notFound();
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent(DELETE_START_PATH)}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent(DELETE_START_PATH)}`);

  const status = await deletionStatus(supabase);
  if (!status.ok) return <TryAgain />;
  if (status.pending) redirect(RESTORE_PATH);
  if (status.blocked) return <AskTheOwner />;
  const summary = await loadDeleteSummary(supabase, session.user.id);

  return <WhatHappensScreen coins={summary.coins} pro={summary.pro} />;
}
