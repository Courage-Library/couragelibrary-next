/**
 * SIGNED-IN-DEVICES (owner text 26 Dec 2026): "You were signed out on this device. Sign in again to continue."
 *
 * Supabase answers a session that was ended elsewhere (its row deleted: another device's "Sign out", "Sign out all other
 * devices", "Sign out of all devices", a password change) exactly like "nobody signed in" (auth-js maps session_not_found
 * to AuthSessionMissingError; an expired access token fails its refresh instead). The difference is on this side: the
 * browser still SENT the app's auth cookie. So: the request carried an auth cookie AND the session check says "none" →
 * the sign-in page shows the notice. A visitor without the cookie (never signed in, or signed out here — signOut clears
 * it) never sees it; neither does a transient failure ("error" is not "none"). Pure: used by the middleware + the gate.
 */
import type { SessionState } from "@/lib/auth/session-state";

/** the @supabase/ssr session cookie (chunked .0 / .1 …), never the PKCE "-code-verifier" cookie */
export const AUTH_COOKIE_RX = /^sb-[^=;]+-auth-token(?:\.\d+)?$/;

export function hadAuthCookie(names: readonly string[]): boolean {
  return names.some((n) => AUTH_COOKIE_RX.test(n));
}

/** "device-signed-out" when this device's session was ended elsewhere, else null */
export function deviceSignedOutNotice(hadCookie: boolean, session: SessionState<unknown>): "device-signed-out" | null {
  return hadCookie && session.state === "none" ? "device-signed-out" : null;
}
