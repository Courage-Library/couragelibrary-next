import "server-only";

/**
 * SECURITY-HARDENING 167 (owner decision 4, 2026-12-10) — QA fixture mocks are invisible to real users.
 * After CONTENT-PURGE-1 the live journeys COMMIT, for about an hour per run, a PUBLISHED QA fixture mock on the internal,
 * inactive QA exam. A mock is a FIXTURE when its template is inactive OR its slug starts with `qa-fixture-run-`
 * (the same rule as fn_mock_test_published, migration 167). The mock detail page, a start / resume and the leaderboard
 * refuse a fixture mock — EXCEPT for a QA identity marked by the SERVER-SIDE flag app_metadata.qa_fixture_access === true
 * (only the service role / a migration can write app_metadata; 167 sets it for the 4 permanent QA identities). The flag
 * is read from supabase.auth.getUser() on the server (the auth server's current user record, not a JWT claim, so a
 * flag change needs no re-sign-in). An e-mail address or domain is NEVER the test: a real user can sign up with any
 * address. Gate: scripts/test_security_hardening_167.cjs (offline, with negative controls).
 */
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { QA_RUN_SLUG_PREFIX } from "@/lib/qa/fixtures";

export const QA_FIXTURE_ACCESS_FLAG = "qa_fixture_access" as const;

/** a QA fixture mock: its template is not active, or its slug carries the QA fixture prefix. Pure. */
export function isFixtureMock(mock: { slug: string | null | undefined; templateActive: boolean | null | undefined }): boolean {
  return mock.templateActive !== true || String(mock.slug ?? "").startsWith(QA_RUN_SLUG_PREFIX);
}

/** the server-side QA flag on an auth user (app_metadata only — never user_metadata, never the e-mail). Pure. */
export function hasQaFixtureAccess(user: { app_metadata?: Record<string, unknown> | null } | null | undefined): boolean {
  return user?.app_metadata?.[QA_FIXTURE_ACCESS_FLAG] === true;
}

/** the signed-in viewer (supabase.auth.getUser(), server) carries the flag — and, when given, is that user id */
export async function viewerHasQaFixtureAccess(expectedUserId?: string | null): Promise<boolean> {
  try {
    const supabase = await createServerSupabaseClient();
    const { data } = await supabase.auth.getUser();
    const user = data?.user ?? null;
    if (!user || (expectedUserId && user.id !== expectedUserId)) return false;
    return hasQaFixtureAccess(user);
  } catch {
    return false; // fail closed: no session → no fixture access
  }
}

/** true when the viewer must NOT see / start / rank this mock (a fixture mock and no QA flag) */
export async function fixtureMockRefused(
  mock: { slug: string | null | undefined; templateActive: boolean | null | undefined },
  expectedUserId?: string | null,
): Promise<boolean> {
  if (!isFixtureMock(mock)) return false;
  return !(await viewerHasQaFixtureAccess(expectedUserId));
}
