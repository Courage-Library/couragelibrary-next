import type { ReactNode } from "react";
import { headers } from "next/headers";
import { PATHNAME_HEADER } from "@/lib/http/pathname-header";
import { getAccess } from "@/lib/auth/access";
import { SessionUnavailableBanner } from "@/components/auth/session-unavailable";
import { AuthFooter } from "@/components/footer/auth-footer";
import { SignedOutHeader } from "@/components/shell/signed-out-header";

/**
 * AUTH-FRAME-1 (owner bug 26 Dec 2026: after a password reset the dashboard rendered without the student shell): THE frame
 * of the four auth pages (sign-in, sign-up, forgot password, set new password), chosen by their ROUTE GROUP app/(auth) —
 * never from the request path. A layout is not re-rendered on a client navigation, so the old site-wide shell that picked
 * this frame by path kept it on the dashboard after leaving an auth page; now leaving app/(auth) for app/(site) always
 * renders THE app shell fresh, and coming back renders this frame fresh.
 * Same as before for the student: skip link; the visitor header only when signed out (AUTH-SIGNED-IN-REDIRECT: a
 * signed-in visitor — the recovery session on Set new password — gets no header); the session banner when Supabase is
 * unreachable (AUTH-1 2a); <main> at least one viewport tall; THE small auth footer (SIGNIN-REDESIGN-1).
 */
export async function AuthFrame({ children }: { children: ReactNode }) {
  const [session, pathname] = await Promise.all([
    getAccess(),
    // the path only picks the header language and its active link (never the frame)
    headers().then((h) => h.get(PATHNAME_HEADER) ?? "/auth/login", () => "/auth/login"),
  ]);
  const signedIn = session.state === "user";
  return (
    <>
      <a
        href="#main-content"
        className="sr-only z-90 rounded-control bg-surface px-4 py-3 text-body-sm font-semibold text-primary-700 shadow-e2 focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:inline-flex focus:min-h-12 focus:items-center focus-ring"
      >
        Skip to content
      </a>
      {!signedIn && <SignedOutHeader pathname={pathname} />}
      {session.state === "error" && <SessionUnavailableBanner />}
      <main id="main-content" tabIndex={-1} className="min-h-dvh flex-1 outline-none">
        {children}
      </main>
      <AuthFooter />
    </>
  );
}
