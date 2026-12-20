/**
 * ADMIN-UX-13 (item 149): pure logic of Admin › Students — query parsing, rows, filters and the four counts. No clients, no
 * env (the offline gate ADMIN-UX-13 loads it). The server wiring is lib/admin/students-directory.ts (server-only).
 *
 * ONE source for counts AND list (owner decision 1): both are computed from the SAME scanned rows, and a row is a test
 * account only by isTestAccount (lib/admin/test-accounts.ts). Counts never include a test account; the list hides them
 * unless "Show test accounts" is on. When the scan hit its bound the counts are null ("Not available"), never an
 * undercount.
 */
import { isTestAccount } from "./test-accounts";
import { displayRole, type AuthUserLike } from "./users-directory-core";
import type { TeamRow } from "@/lib/auth/team-roles.server";

export const STUDENTS_PER_PAGE = 25;
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_MS = 330 * 60 * 1000;

export type PlanFilter = "all" | "pro" | "free";
export type RoleFilter = "all" | "student" | "staff" | "admin";
export type JoinedFilter = "all" | "week" | "30d" | "90d";

export interface StudentQuery {
  q: string;
  plan: PlanFilter;
  role: RoleFilter;
  joined: JoinedFilter;
  /** "Show test accounts" (off by default) */
  test: boolean;
  page: number;
}

export const PLAN_OPTIONS: ReadonlyArray<{ value: PlanFilter; label: string }> = [
  { value: "all", label: "Any plan" },
  { value: "pro", label: "Pro" },
  { value: "free", label: "Free" },
];
export const ROLE_OPTIONS: ReadonlyArray<{ value: RoleFilter; label: string }> = [
  { value: "all", label: "Any role" },
  { value: "student", label: "Students" },
  { value: "staff", label: "Staff" },
  { value: "admin", label: "Admins" },
];
export const JOINED_OPTIONS: ReadonlyArray<{ value: JoinedFilter; label: string }> = [
  { value: "all", label: "Any time" },
  { value: "week", label: "This week" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
];

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const pick = <T extends string>(v: string | undefined, allowed: ReadonlyArray<{ value: T }>, dflt: T): T =>
  (allowed.find((o) => o.value === v)?.value ?? dflt) as T;

/** the URL → a query; unknown values fall back to the default (never a guess) */
export function parseStudentQuery(sp: Params): StudentQuery {
  const page = Number(one(sp.page));
  return {
    q: String(one(sp.q) ?? "").trim().toLowerCase().slice(0, 120),
    plan: pick(one(sp.plan), PLAN_OPTIONS, "all"),
    role: pick(one(sp.role), ROLE_OPTIONS, "all"),
    joined: pick(one(sp.joined), JOINED_OPTIONS, "all"),
    test: one(sp.test) === "1",
    page: Number.isInteger(page) && page >= 1 && page <= 100000 ? page : 1,
  };
}

/** the query → its URL (defaults left out) */
export function studentsHref(q: Partial<StudentQuery>, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (q.q) p.set("q", q.q);
  if (q.plan && q.plan !== "all") p.set("plan", q.plan);
  if (q.role && q.role !== "all") p.set("role", q.role);
  if (q.joined && q.joined !== "all") p.set("joined", q.joined);
  if (q.test) p.set("test", "1");
  if (q.page && q.page > 1) p.set("page", String(q.page));
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const s = p.toString();
  return s ? `/admin/students?${s}` : "/admin/students";
}

export interface EntitlementLike {
  user_id: string;
  entitlement_type: string;
  is_active: boolean;
  revoked_at: string | null;
  starts_at: string;
  expires_at: string | null;
}

/** the same rule as fn_has_pro (migration 114): a Pro subscription or promotional pass, active, not revoked, started, not expired */
export function isProEntitlement(e: EntitlementLike, nowMs: number): boolean {
  return (
    (e.entitlement_type === "PRO_SUBSCRIPTION" || e.entitlement_type === "PROMOTIONAL_PASS") &&
    e.is_active === true &&
    !e.revoked_at &&
    Date.parse(e.starts_at) <= nowMs &&
    (e.expires_at === null || Date.parse(e.expires_at) > nowMs)
  );
}

export interface ProfileRowLike {
  id: string;
  full_name: string | null;
  username: string | null;
}

export type StudentRole = "student" | "staff" | "admin";

export interface StudentRow {
  id: string;
  name: string;
  email: string;
  username: string | null;
  initials: string;
  plan: "pro" | "free";
  role: StudentRole;
  joinedAt: string;
  /** last sign-in (auth) — "last active" on this page */
  lastActiveAt: string | null;
  hasProfile: boolean;
  isTest: boolean;
}

export function initialsOf(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  const s = parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "?").slice(0, 2);
  return s.toUpperCase();
}

export function toStudentRow(u: AuthUserLike, profile: ProfileRowLike | undefined, proIds: ReadonlySet<string>, team?: ReadonlyMap<string, TeamRow>): StudentRow {
  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  const metaName = typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : null;
  const email = u.email || "";
  const name = (profile?.full_name || metaName || email.split("@")[0] || "Student").trim();
  return {
    id: u.id,
    name,
    email,
    username: profile?.username ?? null,
    initials: initialsOf(name),
    plan: proIds.has(u.id) ? "pro" : "free",
    role: displayRole(team?.get(u.id)),
    joinedAt: u.created_at,
    lastActiveAt: u.last_sign_in_at ?? null,
    hasProfile: Boolean(profile),
    isTest: isTestAccount(email),
  };
}

/** Monday 00:00 India time of the week that contains nowMs (UTC ms) */
export function istWeekStartMs(nowMs: number): number {
  const ist = new Date(nowMs + IST_MS);
  const sinceMonday = (ist.getUTCDay() + 6) % 7;
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - sinceMonday) - IST_MS;
}

function joinedSince(j: JoinedFilter, nowMs: number): number {
  if (j === "week") return istWeekStartMs(nowMs);
  if (j === "30d") return nowMs - 30 * DAY_MS;
  if (j === "90d") return nowMs - 90 * DAY_MS;
  return -Infinity;
}

/** live search: name, e-mail or username contains the text */
export function matchesSearch(r: StudentRow, q: string): boolean {
  if (!q) return true;
  return r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q) || (r.username ?? "").toLowerCase().includes(q);
}

/** the list: test accounts hidden unless asked for; newest first */
export function filterStudents(rows: readonly StudentRow[], query: StudentQuery, nowMs: number): StudentRow[] {
  const since = joinedSince(query.joined, nowMs);
  return rows
    .filter(
      (r) =>
        (query.test || !r.isTest) &&
        (query.plan === "all" || r.plan === query.plan) &&
        (query.role === "all" || r.role === query.role) &&
        Date.parse(r.joinedAt) >= since &&
        matchesSearch(r, query.q),
    )
    .sort((a, b) => Date.parse(b.joinedAt) - Date.parse(a.joinedAt));
}

export interface StudentCounts {
  /** real (non-test) accounts with the student role */
  students: number;
  joinedThisWeek: number;
  activeLast7Days: number;
  onPro: number;
  /** real accounts (any role) without a user_profiles row — the warning card shows only when > 0 */
  missingProfiles: number;
}

/** the four counts: real accounts only (isTestAccount), never a test account */
export function studentCounts(rows: readonly StudentRow[], nowMs: number): StudentCounts {
  const real = rows.filter((r) => !r.isTest);
  const students = real.filter((r) => r.role === "student");
  const week = istWeekStartMs(nowMs);
  return {
    students: students.length,
    joinedThisWeek: students.filter((r) => Date.parse(r.joinedAt) >= week).length,
    activeLast7Days: students.filter((r) => r.lastActiveAt !== null && Date.parse(r.lastActiveAt) >= nowMs - 7 * DAY_MS).length,
    onPro: students.filter((r) => r.plan === "pro").length,
    missingProfiles: real.filter((r) => !r.hasProfile).length,
  };
}

export interface StudentDirectoryView {
  rows: StudentRow[];
  /** rows matching the query (all pages) */
  total: number;
  /** null = "Not available" (scan bound hit or a read failed) — never an undercount */
  counts: StudentCounts | null;
  /** test accounts left out of this list (0 when "Show test accounts" is on) */
  testHidden: number;
  query: StudentQuery;
  perPage: number;
  /** the account scan hit its bound: the list may be incomplete and the counts are not shown */
  capped: boolean;
  loadError: boolean;
}

/** counts + list from the SAME rows */
export function buildStudentDirectory(all: readonly StudentRow[], query: StudentQuery, nowMs: number, capped: boolean): StudentDirectoryView {
  const matched = filterStudents(all, query, nowMs);
  const testHidden = query.test ? 0 : filterStudents(all, { ...query, test: true }, nowMs).length - matched.length;
  const perPage = STUDENTS_PER_PAGE;
  const pages = Math.max(1, Math.ceil(matched.length / perPage));
  const page = Math.min(query.page, pages);
  return {
    rows: matched.slice((page - 1) * perPage, page * perPage),
    total: matched.length,
    counts: capped ? null : studentCounts(all, nowMs),
    testHidden,
    query: { ...query, page },
    perPage,
    capped,
    loadError: false,
  };
}
