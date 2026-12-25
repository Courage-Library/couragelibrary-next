import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getAppEnv } from "@/config/env";
import type { Database } from "@/types/database";
import { fromSsrClient } from "@/lib/supabase/types";
import { sanitizeAdminPath } from "@/lib/auth/safe-redirect";
import { getSessionState } from "@/lib/auth/session-state";
import { deviceSignedOutNotice, hadAuthCookie } from "@/lib/auth/device-signed-out";
import { authTimeoutFetch } from "@/lib/supabase/auth-fetch";
import { AGE_CONFIRM_PATH, isAgeGateEnabled, needsAgeGate } from "@/lib/auth/age-gate";
import { RESTORE_PATH, isDeletionPendingUser, needsRestoreGate } from "@/lib/privacy/account-deletion";
import { returnTarget, signedInArea } from "@/lib/auth/signed-in-routes";
import { isSignedOutOnlyPage, signedInLanding } from "@/lib/auth/signed-out-only";
import { PRIVATE_NOINDEX_VALUE } from "@/lib/seo/private-routes";
import { PATHNAME_HEADER } from "@/lib/http/pathname-header";

export interface CookieToSet {
  name: string;
  value: string;
  options: CookieOptions;
}

/**
 * Helper to update and refresh user auth tokens inside Next.js Middleware.
 */
export async function updateSession(request: NextRequest) {
  // SEC-1C L-04: forward the pathname (always overwritten — a client-sent value never passes) on every request this
  // middleware lets through; rebuilt after a cookie refresh so the refreshed cookies are forwarded too
  const forward = () => {
    const headers = new Headers(request.headers);
    headers.set(PATHNAME_HEADER, request.nextUrl.pathname);
    return NextResponse.next({ request: { headers } });
  };
  let supabaseResponse = forward();

  const { supabaseUrl, supabaseAnonKey } = getAppEnv();

  if (!supabaseUrl || !supabaseAnonKey) {
    return supabaseResponse;
  }

  // TYPES-1 B6: typed as SupabaseClient<Database> via fromSsrClient (@supabase/ssr 0.5.2 generic-order mismatch).
  const supabase = fromSsrClient(createServerClient<Database>(
    supabaseUrl,
    supabaseAnonKey,
    {
      // AUTH-1 2a: auth requests are time-limited (a hanging Auth endpoint must not hang every request)
      global: { fetch: authTimeoutFetch },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        // SESSION-RACE-1: buffered — applied only after the session is classified (below)
        setAll(cookiesToSet: CookieToSet[]) {
          pendingCookies = cookiesToSet;
        },
      },
    }
  ));
  let pendingCookies: CookieToSet[] | null = null;

  // SIGNED-IN-DEVICES: read BEFORE the session check (a failed refresh replaces the cookies): did this browser send one?
  const sentAuthCookie = hadAuthCookie(request.cookies.getAll().map((c) => c.name));
  // Refresh auth token. AUTH-1 2a: tri-state — a transient Supabase failure ("error") is not "signed out".
  const session = await getSessionState(supabase);
  // SIGNED-IN-DEVICES: the session was ended on another device → the sign-in page says so ("device-signed-out")
  const endedElsewhere = deviceSignedOutNotice(sentAuthCookie, session);
  // SESSION-RACE-1: on a transient result (network, or a refresh lost to a parallel request) the cookies are left as the
  // browser sent them — never cleared: the parallel request that won the refresh has already set the new ones
  const toSet = pendingCookies as CookieToSet[] | null; // assigned inside setAll (TS does not track the closure)
  if (toSet && session.state !== "error") {
    toSet.forEach(({ name, value }) => request.cookies.set(name, value));
    supabaseResponse = forward();
    toSet.forEach(({ name, value, options }) => supabaseResponse.cookies.set(name, value, options));
  }

  // SEC-1C defence in depth: anonymous requests for admin PAGES go to login. Role decisions stay in
  // the canonical page guard (requireAdminPage); /api/admin routes keep their own 401 JSON.
  // On "error" nothing is redirected here: requireAdminPage denies and shows the retry page (fail closed).
  const { pathname } = request.nextUrl;
  if (session.state === "none" && (pathname === "/admin" || pathname.startsWith("/admin/"))) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/auth/login";
    loginUrl.search = "";
    loginUrl.searchParams.set("next", sanitizeAdminPath(pathname));
    if (endedElsewhere) loginUrl.searchParams.set("m", endedElsewhere);
    const redirectResponse = NextResponse.redirect(loginUrl);
    supabaseResponse.cookies.getAll().forEach((c) => redirectResponse.cookies.set(c));
    return redirectResponse;
  }

  // PAGE-AUTH-REDIRECTS (owner, 2026-12-17): the listed signed-in pages → a real 307 to sign-in with the return path (GET /
  // HEAD only: a server-action POST answers for itself). /faculty/* is stricter: every method, and a session that cannot be
  // read is refused here too (retry page). On "error" the student pages pass on to their own guard + RLS. No role decision.
  const area = session.state === "user" ? null : signedInArea(pathname);
  const pageRequest = request.method === "GET" || request.method === "HEAD";
  if (area === "faculty" || (area === "student" && session.state === "none" && pageRequest)) {
    const target = request.nextUrl.clone();
    target.pathname = session.state === "error" ? "/auth/unavailable" : "/auth/login";
    target.search = "";
    target.searchParams.set("next", returnTarget(pathname, request.nextUrl.search));
    if (endedElsewhere) target.searchParams.set("m", endedElsewhere);
    const redirectResponse = NextResponse.redirect(target);
    // a middleware redirect does not carry next.config's headers on Cloudflare: these addresses stay noindex (SEO-1)
    redirectResponse.headers.set("X-Robots-Tag", PRIVATE_NOINDEX_VALUE);
    supabaseResponse.cookies.getAll().forEach((c) => redirectResponse.cookies.set(c));
    return redirectResponse;
  }

  // AUTH-SIGNED-IN-REDIRECT (owner bug 24 Dec 2026): a signed-in GET / HEAD for sign-in, sign-up or forgot-password → a
  // real 307 to the safe `next` (THE safe-next rule) or /dashboard — never the form inside the student shell. A POST (the
  // sign-in action itself) passes; "error" (session unreadable) shows the form. /auth/update-password and /auth/confirm
  // are not in the list (a recovery session is signed in).
  if (session.state === "user" && pageRequest && isSignedOutOnlyPage(pathname)) {
    const target = request.nextUrl.clone();
    const landing = new URL(signedInLanding(request.nextUrl.searchParams.get("next")), target);
    target.pathname = landing.pathname;
    target.search = landing.search;
    const redirectResponse = NextResponse.redirect(target);
    redirectResponse.headers.set("X-Robots-Tag", PRIVATE_NOINDEX_VALUE);
    supabaseResponse.cookies.getAll().forEach((c) => redirectResponse.cookies.set(c));
    return redirectResponse;
  }

  // PRIVACY-1 Phase A (migration 181): an account with a pending deletion (the server-written deletion flag) that
  // signs in within the 7 days opens /account/restore first — GET page requests only; auth, API, legal pages and the
  // pending page are exempt. No flag check: an account that is already pending is never stuck. Checked BEFORE the 18+
  // gate, and a pending account skips the 18+ gate (no loop between /account/restore and /confirm-age).
  const deletionPending = session.state === "user" && isDeletionPendingUser(session.user);
  if (session.state === "user" && needsRestoreGate({ method: request.method, pathname, user: session.user })) {
    const restoreUrl = request.nextUrl.clone();
    restoreUrl.pathname = RESTORE_PATH;
    restoreUrl.search = "";
    const redirectResponse = NextResponse.redirect(restoreUrl);
    redirectResponse.headers.set("X-Robots-Tag", PRIVATE_NOINDEX_VALUE);
    supabaseResponse.cookies.getAll().forEach((c) => redirectResponse.cookies.set(c));
    return redirectResponse;
  }

  // AGE-18 (owner decision; flag AGE_GATE_ENABLED, default off): a signed-in user who has not confirmed 18+ opens
  // /confirm-age first (GET page requests only; auth, API and public legal pages are exempt). Decided from the session's
  // server-written 18+ flag (lib/auth/age-gate reads it; no role decision here; user-editable metadata is never trusted)
  // — no database query here; the record of truth is user_profiles.adult_confirmed_at.
  if (
    session.state === "user" &&
    !deletionPending &&
    needsAgeGate({ enabled: isAgeGateEnabled(), method: request.method, pathname, user: session.user })
  ) {
    const ageUrl = request.nextUrl.clone();
    ageUrl.pathname = AGE_CONFIRM_PATH;
    ageUrl.search = "";
    ageUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`.slice(0, 512));
    const redirectResponse = NextResponse.redirect(ageUrl);
    supabaseResponse.cookies.getAll().forEach((c) => redirectResponse.cookies.set(c));
    return redirectResponse;
  }

  return supabaseResponse;
}
