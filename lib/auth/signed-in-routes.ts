import { isFeatureEnabled, type FeatureKey } from "@/config/features";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { isPracticeEnabled } from "@/lib/practice/flag";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { isSupportTicketsEnabled } from "@/lib/support/tickets";
import { isAccountDeletionEnabled } from "@/lib/privacy/account-deletion";
import { sanitizeRedirectPath } from "@/lib/auth/safe-redirect";

/**
 * PAGE-AUTH-REDIRECTS (owner, 2026-12-17): THE list of signed-in pages. The middleware (lib/supabase/middleware.ts) answers
 * a signed-out request for one of them with a real 307 to sign-in; a redirect() inside a page under a loading.tsx is
 * streamed inside a 200. Every page also keeps its own guard (getServerSession / requireFacultyPage): the middleware is the
 * first layer, never the only one. /admin is not listed here — it keeps its own rule and requireAdminPage.
 *
 * Patterns are the app-folder route (`[x]` = exactly one segment). Gate PAGE-AUTH fails on a page that is neither listed here
 * nor in the gate's public list. `enabled`: while the feature is off the page stays "not found", never a sign-in prompt for
 * a page that does not exist. Pure and edge-safe: env flags only, no I/O, no role decision.
 */
export interface SignedInRoute {
  route: string;
  enabled?: () => boolean;
}

const feature = (key: FeatureKey) => () => isFeatureEnabled(key);

export const SIGNED_IN_ROUTES: readonly SignedInRoute[] = [
  { route: "/dashboard" },
  { route: "/billing" },
  { route: "/wallet" },
  { route: "/store" },
  { route: "/notifications" },
  // DAILY-STUDY-PLAN Phase 1: the full "Today's plan" page (no flag: the plan is free for everyone, D2)
  { route: "/plan" },
  { route: "/settings/profile", enabled: () => isProfilesEnabled() },
  // PRIVACY-1 Phase A (mockup 127): the delete screens (flag ACCOUNT_DELETION_ENABLED) and the restore screen (no flag:
  // an account that is already pending is never stuck)
  { route: "/settings/account/delete", enabled: () => isAccountDeletionEnabled() },
  { route: "/settings/account/delete/confirm", enabled: () => isAccountDeletionEnabled() },
  { route: "/account/restore" },
  // ONBOARD-1 Phase C (owner-approved 21 Dec 2026): the 5 settings sub-pages (username = F8 flag; the rest = onboarding flag)
  { route: "/settings/exams", enabled: () => isOnboardingEnabled() },
  { route: "/settings/username", enabled: () => isProfilesEnabled() },
  { route: "/settings/study-plan", enabled: () => isOnboardingEnabled() },
  { route: "/settings/about", enabled: () => isOnboardingEnabled() },
  { route: "/settings/avatar", enabled: () => isOnboardingEnabled() },
  // ONBOARD-1 Phase C v3 (owner-approved 24 Dec 2026, these 8 exactly): Settings home + its 6 categories and the
  // separate Profile page (all on the F8 profiles flag; their pages 404 while it is off)
  { route: "/settings", enabled: () => isProfilesEnabled() },
  { route: "/settings/account", enabled: () => isProfilesEnabled() },
  { route: "/settings/preparation", enabled: () => isProfilesEnabled() },
  { route: "/settings/privacy", enabled: () => isProfilesEnabled() },
  { route: "/settings/billing", enabled: () => isProfilesEnabled() },
  { route: "/settings/notifications", enabled: () => isProfilesEnabled() },
  { route: "/settings/help", enabled: () => isProfilesEnabled() },
  { route: "/profile", enabled: () => isProfilesEnabled() },
  { route: "/help/tickets", enabled: () => isSupportTicketsEnabled() },
  { route: "/help/tickets/new", enabled: () => isSupportTicketsEnabled() },
  { route: "/mistakes" },
  { route: "/mistakes/[id]" },
  { route: "/mistakes/drill" },
  { route: "/practice/session", enabled: () => isPracticeEnabled() },
  { route: "/memory-lock", enabled: () => isMemoryLockEnabled() },
  { route: "/memory-lock/session", enabled: () => isMemoryLockEnabled() },
  { route: "/mock-tests/[id]/take" },
  { route: "/mock-tests/[id]/result" },
  { route: "/descriptive/[id]/write" },
  { route: "/descriptive/submissions" },
  { route: "/descriptive/submissions/[id]" },
  { route: "/flashcards/[id]/review" },
  { route: "/community/new" },
  { route: "/institutes/[slug]/batches/[batchId]" },
  { route: "/achievements", enabled: feature("LIVE_TESTS") },
  { route: "/certificates", enabled: feature("LIVE_TESTS") },
  { route: "/live-tests/[slug]/take", enabled: feature("LIVE_TESTS") },
  { route: "/live-tests/[slug]/submitted", enabled: feature("LIVE_TESTS") },
  { route: "/live-tests/[slug]/result", enabled: feature("LIVE_TESTS") },
  { route: "/performance", enabled: feature("PSYCHOMETRICS") },
  { route: "/battles", enabled: feature("BATTLES") },
  { route: "/battles/[id]", enabled: feature("BATTLES") },
];

const COMPILED = SIGNED_IN_ROUTES.map((r) => ({
  enabled: r.enabled,
  re: new RegExp(`^${r.route.replace(/\[[^\]/]+\]/g, "[^/]+")}$`),
}));

/** The path as the router matches it: percent-decoded, no trailing slash. An undecodable path is used as it is. */
function routePath(pathname: string): string {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    // kept as sent
  }
  return p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
}

/** "faculty" → everything under /faculty (no flag; refused when the session cannot be read); "student" → a listed page. */
export function signedInArea(pathname: string): "student" | "faculty" | null {
  const p = routePath(pathname);
  if (p === "/faculty" || p.startsWith("/faculty/")) return "faculty";
  return COMPILED.some((r) => r.re.test(p) && (!r.enabled || r.enabled())) ? "student" : null;
}

/** The return target after sign-in: path + query; a query the sanitizer refuses is dropped, the path is kept. */
export function returnTarget(pathname: string, search: string): string {
  return sanitizeRedirectPath(`${pathname}${search}`, sanitizeRedirectPath(pathname));
}
