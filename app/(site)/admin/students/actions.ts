"use server";

import { guardAdminAction, type ActionFailure } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { displayRole } from "@/lib/admin/users-directory-core";
import { teamRolesOf } from "@/lib/auth/team-roles.server";
import { isTestAccount } from "@/lib/admin/test-accounts";
import { isProEntitlement, matchesSearch, type EntitlementLike } from "@/lib/admin/students-core";
import { loadStudentRows } from "@/lib/admin/students-directory";
import type { MemberMatch, StudentDetail } from "@/lib/admin/students-view";

/**
 * ADMIN-UX-13 (item 149): READ-ONLY reads behind the Students panel and the Library Pro member search. ADMIN only (the
 * Students pages are admin-only); nothing here writes, and there is no role change anywhere (owner scope). Each read is
 * for ONE student (no per-row queries). Failures log an operation + Postgres code only and show "Not available".
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const log = (op: string, code: string | null | undefined) =>
  reportWriteFailure({ fn: "StudentDetail", table: op, op: "select", code: code ?? null, ids: { op } });

type Result<T> = { ok: true; data: T } | { ok: false; error: string } | ActionFailure;

export async function getStudentDetailAction(userId: string): Promise<Result<StudentDetail>> {
  const auth = await guardAdminAction({ permission: "students.view_basic" });
  if (!auth.ok) return auth;
  if (!UUID.test(String(userId ?? ""))) return { ok: false, error: "Unknown student." };
  const sb = createAdminServerSupabaseClient();
  const { data: authData, error: authError } = await sb.auth.admin.getUserById(userId);
  if (authError || !authData?.user) {
    if (authError) log("auth.users", authError.code);
    return { ok: false, error: "This account could not be loaded." };
  }
  const u = authData.user;
  const now = Date.now();
  const [profile, ents, results, vault, goal, tickets] = await Promise.all([
    sb.from("user_profiles").select("full_name, username, language_preference").eq("id", userId).maybeSingle(),
    sb.from("user_entitlements").select("id, user_id, entitlement_type, source, is_active, revoked_at, starts_at, expires_at, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(50),
    sb.from("test_results").select("accuracy_percentage").eq("user_id", userId).limit(1000),
    sb.from("user_mistake_vault").select("id", { count: "exact", head: true }).eq("user_id", userId),
    sb.from("user_exam_goals").select("priority_rank, exams(title)").eq("user_id", userId).eq("is_active", true).order("priority_rank", { ascending: true }).limit(1),
    sb.from("support_tickets").select("id", { count: "exact", head: true }).eq("user_id", userId).in("status", ["OPEN", "IN_PROGRESS"]),
  ]);
  for (const [op, r] of [["user_profiles", profile], ["user_entitlements", ents], ["test_results", results], ["user_mistake_vault", vault], ["user_exam_goals", goal], ["support_tickets", tickets]] as const) {
    if (r.error) log(op, r.error.code);
  }

  const entRows = (ents.data ?? []) as Array<EntitlementLike & { id: string; source: string | null; created_at: string }>;
  const current = entRows.filter((e) => isProEntitlement(e, now)).sort((a, b) => (b.expires_at ?? "9999").localeCompare(a.expires_at ?? "9999"))[0] ?? null;
  const accuracies = (results.data ?? []).map((r) => Number(r.accuracy_percentage)).filter((n) => Number.isFinite(n));
  const goalRow = (goal.data ?? [])[0] as { exams?: { title?: string | null } | Array<{ title?: string | null }> | null } | undefined;
  const exam = Array.isArray(goalRow?.exams) ? goalRow?.exams[0] : goalRow?.exams;
  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  const name = (profile.data?.full_name || (typeof meta.full_name === "string" ? meta.full_name : null) || (u.email ?? "").split("@")[0] || "Student").trim();

  // RBAC-FIX R-A: the role label from the team tables (never app_metadata); a failed read shows "student"
  const team = await teamRolesOf([u.id]);
  return {
    ok: true,
    data: {
      id: u.id,
      name,
      email: u.email ?? "",
      username: profile.data?.username ?? null,
      role: displayRole(team?.get(u.id)),
      language: profile.error ? null : profile.data?.language_preference === "hi" ? "Hindi" : "English",
      hasProfile: !profile.error && Boolean(profile.data),
      isTest: isTestAccount(u.email),
      joinedAt: u.created_at,
      lastActiveAt: u.last_sign_in_at ?? null,
      plan: ents.error ? null : current ? { kind: "pro", source: current.source, until: current.expires_at } : { kind: "free" },
      activity: {
        mocksTaken: results.error ? null : accuracies.length,
        averageAccuracy: results.error || accuracies.length === 0 ? null : Math.round((accuracies.reduce((s, n) => s + n, 0) / accuracies.length) * 10) / 10,
        mistakeVault: vault.error ? null : (vault.count ?? 0),
        examPreparing: goal.error ? null : (exam?.title ?? ""),
        lastActiveAt: u.last_sign_in_at ?? null,
      },
      openTickets: tickets.error ? null : (tickets.count ?? 0),
      history: ents.error
        ? null
        : entRows.map((e) => ({
            id: e.id,
            kind: e.source === "LIBRARY" ? "Library Pro" : e.entitlement_type === "PRO_SUBSCRIPTION" ? "Pro (paid)" : "Pro pass",
            from: e.starts_at,
            to: e.expires_at,
            state: isProEntitlement(e, now) ? "active" : e.revoked_at ? "ended early" : "ended",
          })),
    },
  };
}

/** Library Pro "member search": name, e-mail or username (the same match as the Students search); at most 8 */
export async function searchMembersAction(query: string): Promise<Result<MemberMatch[]>> {
  const auth = await guardAdminAction({ permission: "students.view_basic" });
  if (!auth.ok) return auth;
  const q = String(query ?? "").trim().toLowerCase().slice(0, 120);
  if (q.length < 2) return { ok: true, data: [] };
  const loaded = await loadStudentRows();
  if (!loaded) return { ok: false, error: "Members could not be searched right now. Try again in a minute." };
  const data = loaded.rows
    .filter((r) => matchesSearch(r, q))
    .sort((a, b) => Number(a.isTest) - Number(b.isTest) || a.name.localeCompare(b.name))
    .slice(0, 8)
    .map((r) => ({ id: r.id, name: r.name, email: r.email, initials: r.initials, plan: r.plan, isTest: r.isTest }));
  return { ok: true, data };
}
