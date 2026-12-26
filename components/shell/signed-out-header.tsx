import { VisitorHeader } from "@/components/nav/visitor-header";
import { navLabels } from "@/content/nav/labels";
import { activeVisitorKey, navCategories, navLangFor, startAction } from "@/lib/nav/visitor-nav";
import { loadNavLive } from "@/lib/nav/live-categories";
import { getSignupAvailability } from "@/lib/auth/signup-availability";

/** Never rejects; streamed to the header so no page waits on the Supabase setting (UX-FIX-1, AUTH1-RESILIENCE-HANG). */
function signupOpen(): Promise<boolean> {
  return getSignupAvailability().then((a) => a !== "closed", () => false);
}

/**
 * NAV-1 Stage A: the visitor header on a per-request page that has no session (the signed-out link set only). It never
 * waits: the start action and the Exams tiles are promises (bounded, never rejecting) that stream inside the header.
 * AUTH-FRAME-1: its own module, shared by THE app shell (app/(site)) and THE auth frame (app/(auth)) — the auth pages
 * never load the student shell's code through it.
 */
export function SignedOutHeader({ pathname }: { pathname: string }) {
  const t = navLabels(navLangFor(pathname));
  return (
    <VisitorHeader
      t={t}
      homeHref="/"
      langSwitch={false}
      categories={loadNavLive().then((live) => navCategories(t, live))}
      start={signupOpen().then((open) => startAction(t, open))}
      auth="out"
      active={activeVisitorKey(pathname)}
      pathname={pathname}
    />
  );
}
