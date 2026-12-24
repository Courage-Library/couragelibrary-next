import { sanitizeRedirectPath } from "@/lib/auth/safe-redirect";

/**
 * AUTH-SIGNED-IN-REDIRECT (owner bug 24 Dec 2026: a signed-in student saw the sign-in form inside the student shell).
 * THE pages that only make sense signed OUT. A signed-in GET / HEAD for one of them is answered by the middleware
 * (lib/supabase/middleware.ts) with a real 307 to `signedInLanding(next)`; each page also keeps its own guard
 * (redirectIfSignedIn, lib/auth/signed-out-only-server.ts). NOT listed, on purpose: /auth/update-password (a recovery
 * session IS signed in) and /auth/confirm (the e-mail link route). Pure and edge-safe: no I/O.
 */
export const SIGNED_OUT_ONLY_PAGES: readonly string[] = ["/auth/login", "/auth/signup", "/auth/forgot-password"];

export function isSignedOutOnlyPage(pathname: string): boolean {
  const p = (pathname.split(/[?#]/)[0] || "/").replace(/(.)\/+$/, "$1");
  return SIGNED_OUT_ONLY_PAGES.includes(p);
}

/**
 * Where a signed-in visitor of a signed-out-only page goes: the `next` the sign-in page was given, through THE safe-next
 * rule (sanitizeRedirectPath: same-origin path only; hostile, encoded or over-long values → the fallback), else
 * /dashboard. Never back onto a signed-out-only page (that would loop).
 */
export function signedInLanding(next: unknown): string {
  const target = sanitizeRedirectPath(next, "/dashboard");
  return isSignedOutOnlyPage(target) ? "/dashboard" : target;
}
