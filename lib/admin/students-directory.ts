import "server-only";
import { TOMBSTONE_USER_ID } from "@/lib/privacy/account-deletion";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { teamRolesOf } from "@/lib/auth/team-roles.server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { MAX_SCAN_PAGES, SCAN_PAGE_SIZE, type AuthUserLike } from "./users-directory-core";
import {
  buildStudentDirectory,
  isProEntitlement,
  STUDENTS_PER_PAGE,
  toStudentRow,
  type EntitlementLike,
  type ProfileRowLike,
  type StudentDirectoryView,
  type StudentQuery,
  type StudentRow,
} from "./students-core";

/**
 * ADMIN-UX-13 (item 149): the Students directory — ONE bounded scan of the auth accounts (MAX_SCAN_PAGES × SCAN_PAGE_SIZE)
 * plus the profiles and the active Pro entitlements, read in pages (PostgREST returns at most 1000 rows a request). The
 * counts AND the list are built from those same rows (students-core.ts). Server-only, service role, called only after
 * requireAdminPage / guardAdminAction (admin). Logs carry an operation name and a Postgres code only — never a row.
 */
type Admin = ReturnType<typeof createAdminServerSupabaseClient>;
const ROW_PAGE = 1000;

const logRead = (op: string, code: string | undefined | null) =>
  reportWriteFailure({ fn: "StudentsDirectory", table: "auth.users", op: "select", code: code ?? null, ids: { op } });

export interface AccountScan {
  users: AuthUserLike[];
  /** more accounts exist than the bound allows */
  capped: boolean;
  error: boolean;
}

/** every auth account, up to the bound */
export async function scanAuthAccounts(admin: Admin = createAdminServerSupabaseClient()): Promise<AccountScan> {
  const users: AuthUserLike[] = [];
  for (let p = 1; p <= MAX_SCAN_PAGES; p++) {
    const { data, error } = await admin.auth.admin.listUsers({ page: p, perPage: SCAN_PAGE_SIZE });
    if (error) {
      logRead("students.scan", error.code);
      return { users, capped: false, error: true };
    }
    // PRIVACY-1 (migration 181): the "Deleted user" account is not a student
    users.push(...(data.users as AuthUserLike[]).filter((u) => u.id !== TOMBSTONE_USER_ID));
    if (data.users.length < SCAN_PAGE_SIZE) return { users, capped: false, error: false };
  }
  return { users, capped: true, error: false };
}

/** all rows of a read, page by page (bounded like the account scan) */
async function readAll<T>(op: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<T[] | null> {
  const out: T[] = [];
  for (let i = 0; i < MAX_SCAN_PAGES; i++) {
    const { data, error } = await page(i * ROW_PAGE, (i + 1) * ROW_PAGE - 1);
    if (error) {
      logRead(op, error.code);
      return null;
    }
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < ROW_PAGE) return out;
  }
  return out;
}

export async function readProfiles(admin: Admin): Promise<ProfileRowLike[] | null> {
  return readAll<ProfileRowLike>("students.profiles", (from, to) => admin.from("user_profiles").select("id, full_name, username").order("id").range(from, to));
}

/** user ids with Pro now (the fn_has_pro rule, isProEntitlement) */
export async function readProUserIds(admin: Admin, nowMs: number): Promise<Set<string> | null> {
  const rows = await readAll<EntitlementLike>("students.entitlements", (from, to) =>
    admin
      .from("user_entitlements")
      .select("user_id, entitlement_type, is_active, revoked_at, starts_at, expires_at")
      .eq("is_active", true)
      .is("revoked_at", null)
      .in("entitlement_type", ["PRO_SUBSCRIPTION", "PROMOTIONAL_PASS"])
      .order("id")
      .range(from, to),
  );
  return rows === null ? null : new Set(rows.filter((e) => isProEntitlement(e, nowMs)).map((e) => e.user_id));
}

/** every account as a row (scan + profiles + Pro); null on a read failure */
export async function loadStudentRows(nowMs: number = Date.now()): Promise<{ rows: StudentRow[]; capped: boolean } | null> {
  const admin = createAdminServerSupabaseClient();
  const [scan, profiles, pro] = await Promise.all([scanAuthAccounts(admin), readProfiles(admin), readProUserIds(admin, nowMs)]);
  if (scan.error || profiles === null || pro === null) return null;
  // RBAC-FIX R-A: team accounts from the team tables; a failed read fails the list (never shows team as students)
  const team = await teamRolesOf(scan.users.map((u) => u.id));
  if (team === null) return null;
  const byId = new Map(profiles.map((p) => [p.id, p]));
  return { rows: scan.users.map((u) => toStudentRow(u, byId.get(u.id), pro, team)), capped: scan.capped };
}

export async function loadStudentDirectory(query: StudentQuery): Promise<StudentDirectoryView> {
  const now = Date.now();
  const loaded = await loadStudentRows(now);
  if (!loaded) {
    return { rows: [], total: 0, counts: null, testHidden: 0, query, perPage: STUDENTS_PER_PAGE, capped: false, loadError: true };
  }
  return buildStudentDirectory(loaded.rows, query, now, loaded.capped);
}
