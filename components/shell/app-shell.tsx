import type { ReactNode } from "react";
import { headers } from "next/headers";
import { PATHNAME_HEADER } from "@/lib/http/pathname-header";
import { navLabels } from "@/content/nav/labels";
import { navCategories } from "@/lib/nav/visitor-nav";
import { loadNavLive } from "@/lib/nav/live-categories";
import { isFeatureEnabled } from "@/config/features";
import { getAccess } from "@/lib/auth/access";
import { SessionUnavailableBanner } from "@/components/auth/session-unavailable";
import { StudentShell } from "@/components/nav/student-shell";
import { loadShellProfile } from "@/lib/settings/server";
import { isPaymentsEnabled } from "@/config/payments";
import { paywallOnForNav, paywallSwitchForDisplay } from "@/lib/access/policy";
import type { ShellFlags } from "./nav-config";
import type { ShellAccount } from "./shell-types";
import { PublicFooter } from "@/components/footer/public-footer";
import { StudentFooter } from "@/components/footer/student-footer";
import { FOOTER_EN } from "@/content/footer";
import { bandAllowed } from "@/lib/site/footer-links";
import { SignedOutHeader } from "@/components/shell/signed-out-header";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { isPracticeEnabled } from "@/lib/practice/flag";
import { isCoinsEnabled, isLessonCoinsEarnEnabled } from "@/lib/coins/flag";
import { CoinsFlagProvider } from "@/lib/coins/flag-context";

/**
 * UX-1b app shell around every route of app/(site): skip link, <main id="main-content">, footer. NAV-1: signed out → THE
 * visitor header (Stage A); signed in → THE student shell (Stage B: sidebar / top bar / bottom bar). Admin routes render
 * only <main> (admin has its own layout).
 * AUTH-FRAME-1 (owner bug 26 Dec 2026): the frame is chosen by the ROUTE GROUP, never from the request path — a layout is
 * not re-rendered on a client navigation or a redirect inside it, so a frame picked from the first path stuck (the
 * dashboard after sign-in / the reset code rendered in the auth frame; the console inside the student shell). The four
 * auth pages are app/(auth) (THE auth frame, components/shell/auth-frame.tsx) and the exam console is app/(exam) (only
 * <main>); the path here only picks the header language, the active link and the admin case.
 * Reads the session once (FOOTER-1: the brand-assets read only fed the old footer logo — the footers use the brand lockup). <main> is at least one viewport tall so the footer starts
 * below the fold and never jumps while page content streams in (CLS).
 */
export async function AppShell({ children }: { children: ReactNode }) {
  // AUTH-1 2a: tri-state session. "error" (Supabase unreachable) shows a retry banner instead of a signed-out shell.
  // RBAC-FIX R-A: the session and its team access come from ONE cached read (getAccess), shared with the page guards
  const [session, pathname] = await Promise.all([
    getAccess(),
    // NAV-1: the path (forwarded by the middleware, SEC-1C) picks the header language and the active link
    headers().then((h) => h.get(PATHNAME_HEADER) ?? "/", () => "/"),
  ]);
  const user = session.state === "user" ? session.user : null;
  const flags: ShellFlags = { COURSES: isFeatureEnabled("COURSES"), BATTLES: isFeatureEnabled("BATTLES"), PRACTICE: isPracticeEnabled() };
  const account: ShellAccount | null = user
    ? {
        name: (user.user_metadata?.full_name as string | undefined)?.trim() || user.email?.split("@")[0] || "Student",
        email: user.email ?? null,
        // the studio link: any team member (Owner or an active role); students never see it. Not an authorization.
        isStaff: session.state === "user" && session.access.isTeam,
        settings: isProfilesEnabled(),
        profile: isProfilesEnabled(),
        coins: isCoinsEnabled(),
        lessonCoins: isLessonCoinsEarnEnabled(),
      }
    : null;

  const skip = (
    <a
      href="#main-content"
      className="sr-only z-90 rounded-control bg-surface px-4 py-3 text-body-sm font-semibold text-primary-700 shadow-e2 focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:inline-flex focus:min-h-12 focus:items-center focus-ring"
    >
      Skip to content
    </a>
  );
  const content = <CoinsFlagProvider enabled={isCoinsEnabled()}>{children}</CoinsFlagProvider>;

  // ONBOARD-FIX-1 (owner 25 Dec 2026): Settings and Profile render INSIDE the student shell like every other page — the
  // v3 "settings focus" frame is gone (a layout is not re-rendered on client navigation, so a frame picked from the first
  // request path gave two headers / two footers / no sidebar depending on how the student arrived)
  // FOOTER-1: a signed-in student gets THE student slim line; a visitor gets THE public footer (only its Exams column
  // streams, bounded ≤ 800 ms — the shell never waits; the band never reads anything); admin has no footer (its own layout)
  const footer = <StudentFooter />;
  // SIGNIN-REDESIGN-1: the four auth pages' small auth footer lives in THE auth frame (app/(auth)) — AUTH-FRAME-1
  const visitorFooter = pathname.startsWith("/admin") ? null : (
    <PublicFooter
      t={FOOTER_EN}
      categories={loadNavLive().then((live) => navCategories(navLabels("en"), live))}
      // FOOTER-1 (owner, R-6 follow-up): the band never waits on a read — on a per-request page the sign-up state is not
      // known without one, so the band shows the safe default "Explore exams" (the header still streams its own start)
      band={bandAllowed(pathname) ? { open: false, authHint: false } : null}
      paymentsEnabled={isPaymentsEnabled()}
    />
  );

  // NAV-1 Stage B (owner: navigation BY SESSION): a signed-in user gets THE student shell on every per-request page;
  // admin keeps its own layout (unchanged). AUTH-SIGNED-IN-REDIRECT (owner bug 24 Dec 2026): never around the four auth
  // pages — AUTH-FRAME-1: they are not in this group (app/(auth) has its own frame), so no path test is needed here
  if (account && !pathname.startsWith("/admin")) {
    return (
      <>
        {skip}
        <StudentShell
          t={navLabels("en")}
          account={{ name: account.name, isStaff: account.isStaff, profile: account.profile, settings: account.settings }}
          flags={{ practice: flags.PRACTICE, payments: isPaymentsEnabled() }}
          paywall={paywallOnForNav()}
          earlyAccess={paywallSwitchForDisplay().then((s) => s === "off")}
          pathname={pathname}
          profile={user ? loadShellProfile(user.id) : Promise.resolve(null)}
          footer={footer}
        >
          {content}
        </StudentShell>
      </>
    );
  }

  return (
    <>
      {skip}
      {/* UX-FIX-1: start actions point to /auth/signup only while public sign-up is open (streamed: never awaited here).
          NAV-1 Stage A: no session → THE visitor header (admin: none — admin has its own layout). */}
      {!account && !pathname.startsWith("/admin") && <SignedOutHeader pathname={pathname} />}
      {session.state === "error" && <SessionUnavailableBanner />}
      <main id="main-content" tabIndex={-1} className="min-h-dvh flex-1 outline-none">
        {content}
      </main>
      {visitorFooter}
    </>
  );
}
