import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { getOnboardingState, loadStartInputs } from "@/lib/onboarding/server";
import { mainExamSlug } from "@/lib/onboarding/schema";
import { greetingName, resolveStart } from "@/lib/onboarding/start";
import { ONBOARDING_COPY } from "@/content/onboarding";
import { StartView } from "@/components/onboarding/start-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: ONBOARDING_COPY.start.pageTitle, robots: { index: false, follow: false } };

/**
 * ONBOARD-1 Phase A — screen 3 "Start" (decision 119, D7): the first useful action for the main exam (Daily Mock → topic test
 * → lesson → exam page). No main exam ("Decide later", Q4) → the exam list. Setup not completed → the setup.
 */
export default async function OnboardingStartPage() {
  if (!isOnboardingEnabled()) notFound();
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent("/onboarding/start")}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent("/onboarding/start")}`);

  const state = await getOnboardingState(supabase);
  if (state.status && !state.status.completed) redirect("/onboarding");
  const main = mainExamSlug(state);
  if (!main) redirect("/exams");
  const inputs = await loadStartInputs(supabase, main, state.language);
  if (!inputs) redirect("/exams");

  // the greeting uses the student's OWN profile name (RLS: own row), first word only, never an e-mail part
  const { data: me } = await supabase.from("user_profiles").select("full_name").eq("id", session.user.id).maybeSingle();
  return <StartView plan={resolveStart(inputs)} name={greetingName(me?.full_name)} />;
}
