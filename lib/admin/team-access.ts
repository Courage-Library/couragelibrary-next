/**
 * RBAC-RB — the Team & roles page model (owner brief 20 Dec 2026, mockup 127). PURE: no clients, no env, no I/O (the
 * offline gate RBAC-RB loads it). Everything the page shows passes through here:
 *   - parseTeamOverview: the fn_team_overview() answer (migration 180) → typed rows; fails closed (null) on anything
 *     unexpected; keeps ONLY the known fields — an address can never reach the page (the database masks it, and a key
 *     this parser does not know is dropped)
 *   - validateRoleInput / canAssignRole / memberTarget: the server-side refusals before any write (the 178 writers refuse
 *     the same again): owner-only and unknown permissions, archived roles, the Owner as a target
 *   - describeTeamActivity: one admin_audit_logs TEAM_* row → a plain sentence (never an address)
 */

export type FindReason = "OK" | "ALREADY_MEMBER" | "IS_OWNER" | "TEST_ACCOUNT" | "EMAIL_NOT_VERIFIED" | "BLOCKED" | "NOT_FOUND";

export interface TeamPermission {
  key: string;
  area: string;
  label: string;
  ownerOnly: boolean;
}
export interface TeamRole {
  id: string;
  key: string;
  name: string;
  description: string | null;
  builtin: boolean;
  archived: boolean;
  permissions: string[];
  memberCount: number;
}
export interface TeamPerson {
  userId: string;
  isOwner: boolean;
  name: string | null;
  emailMasked: string;
  emailVerified: boolean;
  testAccount: boolean;
  mfaOn: boolean;
  lastSignInAt: string | null;
  memberSince: string | null;
  roleIds: string[];
}
export interface TeamOverview {
  catalog: TeamPermission[];
  roles: TeamRole[];
  people: TeamPerson[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[a-z][a-z_]*\.[a-z][a-z_]*$/;
const ROLE_KEY = /^[a-z][a-z0-9_]{1,39}$/;
/** what fn_team_overview builds: the first 1–2 characters of the local part, four bullets, @domain — or four bullets */
export const MASKED_EMAIL = /^[^@\s\u2022]{1,2}\u2022{4}@[a-z0-9.-]+\.[a-z]{2,}$|^\u2022{4}$/;
const BULLETS = "\u2022\u2022\u2022\u2022";
/** an address — but not the database's mask ("ne••••@example.test": bullets right before the @) */
const EMAIL_LIKE = /[^\s@<>()"',;:\u2022]+@[^\s@<>()"',;:]+\.[a-z]{2,}/gi;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): string | null => (typeof x === "string" && x.length > 0 && x.length <= max ? x : null);
const iso = (x: unknown): string | null => (typeof x === "string" && !Number.isNaN(Date.parse(x)) ? x : null);

/** fn_team_overview() → TeamOverview, or null when the answer is not exactly what migration 180 returns (fail closed) */
export function parseTeamOverview(raw: unknown): TeamOverview | null {
  if (!isObj(raw) || raw.ok !== true || !Array.isArray(raw.catalog) || !Array.isArray(raw.roles) || !Array.isArray(raw.people)) return null;
  const catalog: TeamPermission[] = [];
  for (const c of raw.catalog) {
    if (!isObj(c) || typeof c.key !== "string" || !KEY.test(c.key) || typeof c.area !== "string" || typeof c.owner_only !== "boolean") return null;
    catalog.push({ key: c.key, area: c.area, label: str(c.label, 120) ?? c.key, ownerOnly: c.owner_only });
  }
  const keys = new Set(catalog.map((c) => c.key));
  const roles: TeamRole[] = [];
  for (const r of raw.roles) {
    if (!isObj(r) || typeof r.id !== "string" || !UUID.test(r.id) || typeof r.key !== "string" || !ROLE_KEY.test(r.key)) return null;
    const name = str(r.name, 60);
    if (!name || typeof r.builtin !== "boolean" || typeof r.archived !== "boolean" || !Array.isArray(r.permissions)) return null;
    roles.push({
      id: r.id,
      key: r.key,
      name,
      description: str(r.description, 300),
      builtin: r.builtin,
      archived: r.archived,
      permissions: r.permissions.filter((k): k is string => typeof k === "string" && keys.has(k)),
      memberCount: typeof r.member_count === "number" && Number.isInteger(r.member_count) && r.member_count >= 0 ? r.member_count : 0,
    });
  }
  const roleIds = new Set(roles.map((r) => r.id));
  const people: TeamPerson[] = [];
  for (const p of raw.people) {
    if (!isObj(p) || typeof p.user_id !== "string" || !UUID.test(p.user_id) || typeof p.is_owner !== "boolean" || !Array.isArray(p.role_ids)) return null;
    people.push({
      userId: p.user_id,
      isOwner: p.is_owner,
      name: str(p.name, 80),
      // only the database's mask shape gets through; anything else (an address included) becomes four bullets
      emailMasked: typeof p.email_masked === "string" && MASKED_EMAIL.test(p.email_masked) ? p.email_masked : BULLETS,
      emailVerified: p.email_verified === true,
      testAccount: p.test_account === true,
      mfaOn: p.mfa_on === true,
      lastSignInAt: iso(p.last_sign_in_at),
      memberSince: iso(p.member_since),
      roleIds: p.role_ids.filter((x): x is string => typeof x === "string" && roleIds.has(x)),
    });
  }
  if (people.filter((p) => p.isOwner).length !== 1) return null;
  return { catalog, roles, people };
}

/** fn_team_find_account(email) → { reason, userId } | null (unexpected → null) */
export function parseFindAnswer(raw: unknown): { reason: FindReason; userId: string | null } | "INVALID_INPUT" | null {
  if (!isObj(raw)) return null;
  if (raw.ok === false) return raw.code === "INVALID_INPUT" ? "INVALID_INPUT" : null;
  const reasons: FindReason[] = ["OK", "ALREADY_MEMBER", "IS_OWNER", "TEST_ACCOUNT", "EMAIL_NOT_VERIFIED", "BLOCKED", "NOT_FOUND"];
  if (raw.ok !== true || !reasons.includes(raw.reason as FindReason)) return null;
  const reason = raw.reason as FindReason;
  const userId = typeof raw.user_id === "string" && UUID.test(raw.user_id) ? raw.user_id : null;
  if ((reason === "OK" || reason === "ALREADY_MEMBER") !== (userId !== null)) return null;
  return { reason, userId };
}

/** what the Owner reads after "Find account" (never echoes the address) */
export const FIND_MESSAGES: Record<FindReason, string> = {
  OK: "Account found. Pick a role to add them to the team.",
  ALREADY_MEMBER: "This account is already on the team. Change its role on the Members tab.",
  IS_OWNER: "This is the Owner account. The Owner already holds every permission.",
  TEST_ACCOUNT: "This is a QA / test account. Test accounts can't be added to the team.",
  EMAIL_NOT_VERIFIED: "This account hasn't verified its email yet. Ask them to verify it, then try again.",
  BLOCKED: "This account is blocked. It can't be added to the team.",
  NOT_FOUND: "No account uses that exact email. Ask them to sign up first — no invite email is sent.",
};

/** a whole address the Owner typed (one address only; the database matches it exactly) */
export function normaliseEmailInput(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length >= 3 && e.length <= 254 && /^[^@\s%*]+@[^@\s%*]+\.[^@\s%*]+$/.test(e) ? e : null;
}

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** a role that may be given to a member: it exists and is not archived */
export function canAssignRole(ov: TeamOverview, roleId: unknown): TeamRole | null {
  const r = isUuid(roleId) ? ov.roles.find((x) => x.id === roleId) : undefined;
  return r && !r.archived ? r : null;
}

/** the member a change / remove targets: a current member, never the Owner */
export function memberTarget(ov: TeamOverview, userId: unknown): { ok: true; person: TeamPerson } | { ok: false; code: "IS_OWNER" | "NOT_MEMBER" } {
  const p = isUuid(userId) ? ov.people.find((x) => x.userId === userId) : undefined;
  if (!p) return { ok: false, code: "NOT_MEMBER" };
  if (p.isOwner) return { ok: false, code: "IS_OWNER" };
  return { ok: true, person: p };
}

/** role name / description / permissions as the Owner typed and ticked them → the clean input, or the reason it is refused */
export function validateRoleInput(
  ov: TeamOverview,
  input: { name: unknown; description: unknown; permissions: unknown },
): { ok: true; name: string; description: string | null; permissions: string[] } | { ok: false; code: "INVALID_INPUT" | "OWNER_ONLY_PERMISSION" | "UNKNOWN_PERMISSION" } {
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (name.length < 2 || name.length > 60 || description.length > 300 || !Array.isArray(input.permissions) || input.permissions.length > 200) return { ok: false, code: "INVALID_INPUT" };
  if (/^owner$/i.test(name)) return { ok: false, code: "INVALID_INPUT" };
  const byKey = new Map(ov.catalog.map((c) => [c.key, c]));
  const perms = [...new Set(input.permissions)];
  if (perms.some((k) => typeof k !== "string" || !byKey.has(k))) return { ok: false, code: "UNKNOWN_PERMISSION" };
  if (perms.some((k) => byKey.get(k as string)?.ownerOnly)) return { ok: false, code: "OWNER_ONLY_PERMISSION" };
  return { ok: true, name, description: description || null, permissions: (perms as string[]).sort() };
}

/** a new role's fixed key, from its name + a short random tail (keys never change; names may) */
export function newRoleKey(name: string, tail: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "role";
  const k = `${/^[a-z]/.test(base) ? base : `r_${base}`.slice(0, 30)}_${tail.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6)}`;
  return k === "owner" || !ROLE_KEY.test(k) ? `role_${tail.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || "x"}` : k;
}

/** what the Owner reads when a write is refused (the 178 writers' codes and the checks above) */
export const WRITE_MESSAGES: Record<string, string> = {
  FORBIDDEN: "Only the Owner can change the team. Reload the page and sign in again if this keeps happening.",
  IS_OWNER: "The Owner can't be changed or removed here.",
  NOT_MEMBER: "That person is no longer on the team. Reload the page.",
  INVALID_ROLE: "That role is archived or no longer exists. Pick another role.",
  OWNER_ONLY_PERMISSION: "Owner-only permissions can't be put in a role.",
  UNKNOWN_PERMISSION: "One of the permissions no longer exists. Reload the page.",
  DUPLICATE: "A role with that name already exists. Pick another name.",
  ARCHIVED: "Restore the role before editing it.",
  NOT_FOUND: "That role or account no longer exists. Reload the page.",
  INVALID_INPUT: "Check the name (2–60 characters, not “Owner”) and the description (up to 300 characters).",
  PRESET_ARCHIVE: "Presets can be edited but not archived.",
  NOT_ADDABLE: "This account can't be added. Find it again to see why.",
  FAILED: "That didn't save. Nothing was changed — try again.",
};

/** the areas of lib/auth/permissions.ts in the order the editor shows them, with their headings */
export const AREA_LABELS: ReadonlyArray<readonly [string, string]> = [
  ["team", "Team"],
  ["questions", "Questions"],
  ["mocks", "Mock tests"],
  ["live_tests", "Live tests"],
  ["exams", "Exams"],
  ["knowledge", "Knowledge"],
  ["syllabus", "Syllabus"],
  ["lessons", "Lessons and notes"],
  ["current_affairs", "Current affairs"],
  ["adaptive", "Adaptive practice"],
  ["engagement", "Rewards and engagement"],
  ["people", "Students and support"],
  ["community", "Community"],
  ["system", "System"],
  ["money", "Money and team"],
];

/** the catalog grouped by area (known areas first, in AREA_LABELS order; an unknown area last under its own key) */
export function groupCatalog(catalog: TeamPermission[]): Array<{ area: string; label: string; items: TeamPermission[] }> {
  const known = AREA_LABELS.map(([area, label]) => ({ area, label, items: catalog.filter((c) => c.area === area) }));
  const rest = [...new Set(catalog.map((c) => c.area))].filter((a) => !AREA_LABELS.some(([k]) => k === a)).map((a) => ({ area: a, label: a, items: catalog.filter((c) => c.area === a) }));
  return [...known, ...rest].filter((g) => g.items.length > 0);
}

/** a member's role names ("Staff", "Staff + Support"); none → "No role" */
export function roleNames(ov: TeamOverview, p: TeamPerson): string {
  if (p.isOwner) return "Owner";
  const names = p.roleIds
    .map((id) => ov.roles.find((r) => r.id === id))
    .filter((r): r is TeamRole => Boolean(r))
    .map((r) => (r.archived ? `${r.name} (archived)` : r.name));
  return names.length ? names.join(" + ") : "No role";
}

/** how many permissions a member holds (the union of their roles' — archived roles hold none) */
export function memberPermissionCount(ov: TeamOverview, p: TeamPerson): number {
  if (p.isOwner) return ov.catalog.length;
  const owner = new Set(ov.catalog.filter((c) => c.ownerOnly).map((c) => c.key));
  return new Set(p.roleIds.flatMap((id) => ov.roles.find((r) => r.id === id && !r.archived)?.permissions ?? []).filter((k) => !owner.has(k))).size;
}

/** "Now", "Today, 11:20", "Yesterday", "3 Jan" (IST) — or "Never signed in" */
export function lastActiveLabel(at: string | null, now: Date): string {
  if (!at) return "Never signed in";
  const t = new Date(at);
  const ms = now.getTime() - t.getTime();
  if (ms < 5 * 60 * 1000) return "Now";
  const day = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  const y = new Date(now.getTime() - 86400000);
  if (day(t) === day(now)) return `Today, ${t.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
  if (day(t) === day(y)) return "Yesterday";
  return t.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", ...(t.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

export interface TeamActivityRow {
  id: string;
  action: string;
  actorId: string | null;
  targetId: string | null;
  oldValue: unknown;
  newValue: unknown;
  at: string;
}

/** never let an address through a sentence (a role name the Owner typed could hold one) */
const noAddress = (s: string) => s.replace(EMAIL_LIKE, "an email address");
const keysOf = (v: unknown, k: string): string[] => (isObj(v) && Array.isArray(v[k]) ? (v[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
const nameOf = (v: unknown): string | null => (isObj(v) && typeof v.name === "string" ? v.name : null);

/** one TEAM_* audit row → { who, what } in plain words */
export function describeTeamActivity(row: TeamActivityRow, ov: TeamOverview, viewerId: string): { who: string; what: string } {
  const person = (id: string | null) => (id ? ov.people.find((p) => p.userId === id) : undefined);
  const actor = person(row.actorId);
  const who = row.actorId === null ? "System" : row.actorId === viewerId ? "You" : actor ? (actor.name ?? actor.emailMasked) : "A former member";
  const roleName = (key: string) => ov.roles.find((r) => r.key === key)?.name ?? key;
  const label = (key: string) => ov.catalog.find((c) => c.key === key)?.label ?? key;
  const target = person(row.targetId);
  const targetName = target ? (target.name ?? target.emailMasked) : "a former member";
  let what: string;
  switch (row.action) {
    case "TEAM_MEMBER_SET": {
      const before = keysOf(row.oldValue, "roles").map(roleName);
      const after = keysOf(row.newValue, "roles").map(roleName);
      if (!before.length && after.length) what = `Added ${targetName} as ${after.join(" + ")}`;
      else if (before.length && !after.length) what = `Removed ${targetName} from the team (was ${before.join(" + ")})`;
      else what = `Changed ${targetName} from ${before.join(" + ") || "no role"} to ${after.join(" + ") || "no role"}`;
      break;
    }
    case "TEAM_ROLE_CREATE":
      what = `Created role ${nameOf(row.newValue) ?? "a role"} with ${keysOf(row.newValue, "permissions").length} permissions`;
      break;
    case "TEAM_ROLE_UPDATE": {
      const n = nameOf(row.newValue) ?? "a role";
      const o = nameOf(row.oldValue);
      const was = new Set(keysOf(row.oldValue, "permissions"));
      const now = new Set(keysOf(row.newValue, "permissions"));
      const added = [...now].filter((k) => !was.has(k)).map(label);
      const removed = [...was].filter((k) => !now.has(k)).map(label);
      const parts: string[] = [];
      if (o && o !== n) parts.push(`renamed it from ${o}`);
      if (added.length) parts.push(`added ${added.length > 3 ? `${added.length} permissions` : added.join(", ")}`);
      if (removed.length) parts.push(`removed ${removed.length > 3 ? `${removed.length} permissions` : removed.join(", ")}`);
      what = `Changed role ${n}${parts.length ? `: ${parts.join("; ")}` : " (description)"}`;
      break;
    }
    case "TEAM_ROLE_ARCHIVE":
      what = `Archived role ${nameOf(row.newValue) ?? nameOf(row.oldValue) ?? "a role"}`;
      break;
    case "TEAM_ROLE_RESTORE":
      what = `Restored role ${nameOf(row.newValue) ?? nameOf(row.oldValue) ?? "a role"}`;
      break;
    case "TEAM_BACKFILL":
      what = "Set up the team from the old admin / staff / faculty roles";
      break;
    default:
      what = "Changed the team";
  }
  return { who: noAddress(who), what: noAddress(what) };
}
