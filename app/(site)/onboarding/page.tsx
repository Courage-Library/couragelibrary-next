import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { sanitizeRedirectPath } from "@/lib/auth/safe-redirect";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { AGE_CONFIRM_PATH, isAgeGateEnabled, userNeedsAgeConfirmation } from "@/lib/auth/age-gate";
import { getOnboardingState, setupExams } from "@/lib/onboarding/server";
import { initialPicks } from "@/lib/onboarding/schema";
import { ONBOARDING_COPY } from "@/content/onboarding";
import { OnboardingWizard } from "./onboarding-wizard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: ONBOARDING_COPY.pageTitle, robots: { index: false, follow: false } };

/**
 * ONBOARD-1 Phase A (decision 119; mockup decision 127): 2 steps — exam (up to 3, first = main; "Not sure yet" → qualification +
 * state) → medium (+ the automatic public name). No skip (D2). Behind ONBOARDING_ENABLED (off → 404). Signed-in users
 * only. Prefilled from the user's own saved state (re-openable via "Study preferences"). Finishing opens the Start
 * screen; a real deep link the user was heading to (`next`, sanitized) is honoured instead.
 */
export default async function OnboardingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isOnboardingEnabled()) notFound();
  const sp = await searchParams;
  const next = sanitizeRedirectPath(typeof sp.next === "string" ? sp.next : "", "/dashboard");

  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent("/onboarding")}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent("/onboarding")}`);
  // AGE-18: the 18+ confirmation comes first (the middleware gates first; this is the backstop)
  if (isAgeGateEnabled() && userNeedsAgeConfirmation(session.user)) {
    redirect(`${AGE_CONFIRM_PATH}?next=${encodeURIComponent("/onboarding")}`);
  }

  const [state, { exams, categories }] = await Promise.all([getOnboardingState(supabase), setupExams(supabase)]);
  return (
    <OnboardingWizard
      exams={exams}
      categories={categories}
      initial={{
        language: state.language,
        examSlugs: initialPicks(state, exams.map((e) => e.slug)),
        qualification: state.qualification,
        homeState: state.homeState,
      }}
      username={state.username}
      next={next === "/dashboard" ? null : next}
    />
  );
}
