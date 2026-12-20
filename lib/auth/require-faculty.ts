import "server-only";

import { notFound, redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth/session";
import { loginRedirectPath, sanitizeRedirectPath } from "@/lib/auth/safe-redirect";
import { SESSION_UNAVAILABLE_PATH } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * PAGE-AUTH-REDIRECTS (owner, 2026-12-17): the page guard for /faculty/*. Must be the FIRST awaited call of the page.
 *
 * WHO may open it is decided by the database, with the functions the grading rules use — no role name appears here:
 *   one submission → fn_can_evaluate_submission (what fn_evaluate_descriptive_submission itself asks)
 *   the queue      → the two checks that function is made of: fn_has_permission('descriptive.evaluate') (RBAC-FIX R-A:
 *                    the team permission, MFA included), then fn_has_batch_faculty_access for each batch the user belongs
 *                    to or whose institute they own
 * Both run in the user's own session. The service role reads ONLY the ids of the user's own batches (authenticated has no
 * table grant on them); it decides nothing.
 *
 *   signed out → sign-in (with the return path) · not allowed → 404 · cannot be checked → the retry page (fails closed)
 */
type FacultyAnswer = "yes" | "no" | "unknown";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHECKS_AT_ONCE = 20;

const toAnswer = (r: { data: boolean | null; error: unknown }): FacultyAnswer => (r.error ? "unknown" : r.data === true ? "yes" : "no");

/** The user's own batches: any membership, or a batch of an institute they own. null = could not be read. */
async function ownBatchIds(userId: string): Promise<string[] | null> {
  const admin = createAdminServerSupabaseClient();
  const [member, owned] = await Promise.all([
    admin.from("batch_memberships").select("batch_id").eq("user_id", userId),
    admin.from("institute_batches").select("id, institutes!inner(owner_user_id)").eq("institutes.owner_user_id", userId),
  ]);
  if (member.error || owned.error) return null;
  return [...new Set([...member.data.map((m) => m.batch_id), ...owned.data.map((b) => b.id)])];
}

/** Not exported: the only caller passes the id of the verified session (getUser); nothing else may supply a user id. */
async function facultyAnswer(userId: string, submissionId?: string): Promise<FacultyAnswer> {
  try {
    const supabase = await createServerSupabaseClient();
    if (submissionId !== undefined) {
      if (!UUID_RX.test(submissionId)) return "no";
      return toAnswer(await supabase.rpc("fn_can_evaluate_submission_self", { p_submission_id: submissionId }));
    }
    const staff = toAnswer(await supabase.rpc("fn_has_permission", { p_key: "descriptive.evaluate" }));
    if (staff !== "no") return staff;
    const batches = await ownBatchIds(userId);
    if (!batches) return "unknown";
    let answer: FacultyAnswer = "no";
    for (let i = 0; i < batches.length; i += CHECKS_AT_ONCE) {
      const got = await Promise.all(
        batches.slice(i, i + CHECKS_AT_ONCE).map(async (id) => toAnswer(await supabase.rpc("fn_batch_faculty_access_self", { p_batch_id: id }))),
      );
      if (got.includes("yes")) return "yes";
      if (got.includes("unknown")) answer = "unknown";
    }
    return answer;
  } catch {
    return "unknown";
  }
}

export async function requireFacultyPage(opts: { path: string; submissionId?: string }): Promise<{ userId: string }> {
  const session = await getServerSession();
  if (session.state === "none") redirect(loginRedirectPath(opts.path));
  const answer = session.state === "user" ? await facultyAnswer(session.user.id, opts.submissionId) : "unknown";
  if (session.state !== "user" || answer === "unknown") redirect(`${SESSION_UNAVAILABLE_PATH}?next=${encodeURIComponent(sanitizeRedirectPath(opts.path))}`);
  if (answer === "no") notFound();
  return { userId: session.user.id };
}
