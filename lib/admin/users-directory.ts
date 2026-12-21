import "server-only";
import { TOMBSTONE_USER_ID, countsWithoutTombstone } from "@/lib/privacy/account-deletion";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { teamRolesOf } from "@/lib/auth/team-roles.server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import {
  emailMatches,
  MAX_SCAN_PAGES,
  SCAN_PAGE_SIZE,
  toDirectoryUser,
  USERS_PER_PAGE,
  type AdminUserCounts,
  type AuthUserLike,
  type DirectoryUser,
  type ProfileLike,
} from "./users-directory-core";

/**
 * D-2 (ADMIN-UX-1 Q2): the admin users directory. auth.admin.* needs the service role, so this module is server-only and
 * is called ONLY from the admin-only /admin/users page after requireAdminPage (unchanged). The service-role client never
 * leaves the server; the page passes plain rows to the client component. Real server paging (no 50 cap) and a
 * server-side email search (bounded scan: MAX_SCAN_PAGES × SCAN_PAGE_SIZE accounts).
 */
export interface DirectoryPage {
  users: DirectoryUser[];
  /** total auth users (all) — or the number of matches when searching */
  total: number;
  /**
   * ADMIN-QA-EXCLUDE (152): the count cards — REAL accounts only (the QA domain excluded by fn_admin_user_counts, the
   * same rule as QF-3). null when the counts could not be read: the cards show "—", never an unfiltered number.
   */
  counts: AdminUserCounts | null;
  page: number;
  perPage: number;
  query: string;
  /** the email scan hit its bound (more accounts exist than were searched) */
  truncated: boolean;
  loadError: boolean;
}

const logRead = (op: string, code: string | undefined) =>
  reportWriteFailure({ fn: "AdminUsersDirectory.listUsers", table: "auth.users", op: "select", code: code ?? null, ids: { op } });

/** ADMIN-QA-EXCLUDE (152): the real-account counts; null on any error (never a fallback to an unfiltered count) */
async function readUserCounts(admin: ReturnType<typeof createAdminServerSupabaseClient>): Promise<AdminUserCounts | null> {
  const { data, error } = await admin.rpc("fn_admin_user_counts");
  if (error) {
    logRead("fn_admin_user_counts", error.code);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || typeof row.auth_real !== "number" || typeof row.profiles_real !== "number" || typeof row.auth_qa !== "number") {
    logRead("fn_admin_user_counts.shape", undefined);
    return null;
  }
  return { authReal: row.auth_real, profilesReal: row.profiles_real, qaExcluded: row.auth_qa };
}

/** PRIVACY-1 (migration 181): the "Deleted user" account exists (no e-mail, so the database counts it as a real account). */
async function tombstoneExists(admin: ReturnType<typeof createAdminServerSupabaseClient>): Promise<boolean> {
  try {
    const { data, error } = await admin.auth.admin.getUserById(TOMBSTONE_USER_ID);
    return !error && data?.user?.id === TOMBSTONE_USER_ID;
  } catch {
    return false;
  }
}

export async function listDirectoryUsers(opts: { page: number; query: string; counts?: boolean }): Promise<DirectoryPage> {
  const admin = createAdminServerSupabaseClient();
  const perPage = USERS_PER_PAGE;
  const empty: DirectoryPage = { users: [], total: 0, counts: null, page: opts.page, perPage, query: opts.query, truncated: false, loadError: true };

  // the admin search (app/(site)/admin/search/actions.ts) lists matches only and skips the count read
  const counts = opts.counts === false ? null : countsWithoutTombstone(await readUserCounts(admin), await tombstoneExists(admin));

  let pageUsers: AuthUserLike[] = [];
  let total = 0;
  let truncated = false;

  if (!opts.query) {
    const { data, error } = await admin.auth.admin.listUsers({ page: opts.page, perPage });
    if (error) {
      logRead("listUsers", error.code);
      return empty;
    }
    // PRIVACY-1 (migration 181): the "Deleted user" account (no e-mail, cannot sign in) is not listed
    pageUsers = (data.users as AuthUserLike[]).filter((u) => u.id !== TOMBSTONE_USER_ID);
    // the LIST pages through every account (QA ones included, an admin may need them); the cards use `counts`
    total = typeof data.total === "number" ? data.total : pageUsers.length;
  } else {
    const matches: AuthUserLike[] = [];
    for (let p = 1; p <= MAX_SCAN_PAGES; p++) {
      const { data, error } = await admin.auth.admin.listUsers({ page: p, perPage: SCAN_PAGE_SIZE });
      if (error) {
        logRead("listUsers.scan", error.code);
        return empty;
      }
      for (const u of data.users as AuthUserLike[]) if (emailMatches(u.email, opts.query)) matches.push(u);
      if (data.users.length < SCAN_PAGE_SIZE) break;
      if (p === MAX_SCAN_PAGES) truncated = true;
    }
    total = matches.length;
    pageUsers = matches.slice((opts.page - 1) * perPage, opts.page * perPage);
  }

  const ids = pageUsers.map((u) => u.id);
  let profiles: ProfileLike[] = [];
  if (ids.length) {
    const { data, error } = await admin.from("user_profiles").select("id, full_name, language_preference, is_active").in("id", ids);
    if (error) logRead("profiles.page", error.code);
    profiles = (data ?? []) as ProfileLike[];
  }
  const byId = new Map(profiles.map((p) => [p.id, p]));
  // RBAC-FIX R-A: the role label comes from the team tables; a failed read is logged and the labels fall back to "student"
  const teamRead = await teamRolesOf(ids);
  if (teamRead === null) logRead("team_roles_of", undefined);
  const team = teamRead ?? new Map();

  return {
    users: pageUsers.map((u) => toDirectoryUser(u, byId.get(u.id), team.get(u.id))),
    total,
    counts,
    page: opts.page,
    perPage,
    query: opts.query,
    truncated,
    loadError: false,
  };
}
