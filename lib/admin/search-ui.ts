/**
 * ADMIN-UX-8 (owner design 143): the admin search PANEL's pure rules — scopes and their counts, the "All" view,
 * match highlighting, the Pages list and Recent searches. The server search (app/(site)/admin/search/actions.ts +
 * search-core.ts) is unchanged: it still decides which groups a role may search; this file only arranges what it returns.
 * Pure module (no React, no env; storage passed in): the offline gate (scripts/test_admin_ux8.cjs) loads it.
 */
import { PER_GROUP, type AdminSearchResult, type SearchGroup } from "./search-core";
import type { AdminRole, NavGroup } from "./nav";

export type Scope = "All" | "Questions" | "Users" | "Tickets" | "Pages";
export type GroupScope = Exclude<Scope, "All">;

/** Which result groups each scope shows ("Pages" = the role's pages AND its page actions). */
export const SCOPE_GROUPS: Record<GroupScope, SearchGroup[]> = {
  Pages: ["Pages", "Actions"],
  Questions: ["Questions"],
  Users: ["Users"],
  Tickets: ["Tickets"],
};
/** The order of the groups in the "All" view. */
export const GROUP_SCOPES: GroupScope[] = ["Pages", "Questions", "Users", "Tickets"];
/** The "All" view shows this many per group, then "+N more" (which opens that scope). */
export const ALL_VIEW_PER_GROUP = 3;
export const MAX_RECENT = 5;
export const RECENT_KEY = "cl-admin-search-recent-v1";

export function scopeOf(group: SearchGroup): GroupScope {
  return group === "Actions" ? "Pages" : group;
}

/** Tickets are searchable while support tickets are on — the same flag the nav's Tickets tab follows. */
export function ticketsOnIn(nav: NavGroup[]): boolean {
  return nav.some((g) => g.items.some((it) => (it.tabs?.length ? it.tabs : [it]).some((t) => t.href === "/admin/support")));
}

/** The chips for a role: "Users" only for admins (the server searches users for admins only), Tickets only while on. */
export function scopesFor(role: AdminRole, ticketsOn: boolean): Scope[] {
  const s: Scope[] = ["All", "Questions"];
  if (role === "admin") s.push("Users");
  if (ticketsOn) s.push("Tickets");
  s.push("Pages");
  return s;
}

export function placeholderFor(role: AdminRole, ticketsOn: boolean): string {
  const parts = ["questions"];
  if (role === "admin") parts.push("users");
  if (ticketsOn) parts.push("tickets");
  return `Search ${parts.join(", ")} or pages`;
}

/** Results of one scope (All → every scope the role has). */
export function inScope(results: AdminSearchResult[], scope: Scope, scopes: Scope[]): AdminSearchResult[] {
  if (scope === "All") return results.filter((r) => scopes.includes(scopeOf(r.group)));
  return scopes.includes(scope) ? results.filter((r) => SCOPE_GROUPS[scope].includes(r.group)) : [];
}

/**
 * A chip's count. The server returns at most PER_GROUP per group, so a full group reads "6+" (there may be more);
 * Pages are matched in the browser and are exact. All = the sum, "+" when any group is full.
 */
export function scopeCount(results: AdminSearchResult[], scope: Scope, scopes: Scope[]): { n: number; capped: boolean } {
  if (scope === "All") {
    let n = 0;
    let capped = false;
    for (const s of scopes) {
      if (s === "All") continue;
      const c = scopeCount(results, s, scopes);
      n += c.n;
      capped = capped || c.capped;
    }
    return { n, capped };
  }
  const n = inScope(results, scope, scopes).length;
  return { n, capped: scope !== "Pages" && n >= PER_GROUP };
}

export const countLabel = (c: { n: number; capped: boolean }): string => (c.capped ? `${c.n}+` : String(c.n));

export interface ResultSection {
  scope: GroupScope;
  items: AdminSearchResult[];
  /** results of this group not shown here (the All view) — "+N more" opens the scope */
  more: number;
}

/** The sections to draw: All → each group's first 3 + "+N more"; a scope → all of its results, one section. */
export function sectionsFor(results: AdminSearchResult[], scope: Scope, scopes: Scope[]): ResultSection[] {
  const order = scope === "All" ? GROUP_SCOPES.filter((s) => scopes.includes(s)) : scopes.includes(scope) ? [scope as GroupScope] : [];
  const out: ResultSection[] = [];
  for (const s of order) {
    const all = inScope(results, s, scopes);
    if (!all.length) continue;
    const items = scope === "All" ? all.slice(0, ALL_VIEW_PER_GROUP) : all;
    out.push({ scope: s, items, more: all.length - items.length });
  }
  return out;
}

/** Pages + page actions of the ROLE-FILTERED nav matching the text (fixed client list; no server call). */
export function pageResults(entries: Array<{ label: string; hint: string; href: string; kind: "page" | "action" }>, q: string): AdminSearchResult[] {
  const lower = q.trim().toLowerCase();
  if (!lower) return [];
  return entries
    .filter((e) => e.label.toLowerCase().includes(lower) || e.hint.toLowerCase().includes(lower))
    .map((e) => ({ group: e.kind === "page" ? "Pages" : "Actions", id: `${e.kind}:${e.href}:${e.label}`, label: e.label, detail: e.hint, href: e.href }));
}

/** "Go to pages" before typing: the role's main pages (each section once, no sub-tabs), first 6. */
export function goToPages(entries: Array<{ label: string; hint: string; href: string; kind: "page" | "action" }>, max = 6): AdminSearchResult[] {
  return entries
    .filter((e) => e.kind === "page" && !e.label.includes("›"))
    .slice(0, max)
    .map((e) => ({ group: "Pages" as const, id: `page:${e.href}:${e.label}`, label: e.label, detail: e.hint, href: e.href }));
}

/** The text split into parts, the matches of q (any case) marked — for <mark>. */
export function highlightParts(text: string, q: string): Array<{ text: string; match: boolean }> {
  const needle = q.trim().toLowerCase();
  if (!needle) return [{ text, match: false }];
  const hay = text.toLowerCase();
  const out: Array<{ text: string; match: boolean }> = [];
  let i = 0;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
    if (at > i) out.push({ text: text.slice(i, at), match: false });
    out.push({ text: text.slice(at, at + needle.length), match: true });
    i = at + needle.length;
  }
  if (i < text.length) out.push({ text: text.slice(i), match: false });
  return out.length ? out : [{ text, match: false }];
}

// ------------------------------------------------------------------ Recent (this browser only)

export interface RecentSearch {
  q: string;
  scope: Scope;
}
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const SCOPES: Scope[] = ["All", "Questions", "Users", "Tickets", "Pages"];

/**
 * Whether a search may be kept in Recent: 2+ characters, never a Users-scope search, never a search whose opened
 * result was a user, never text with "@" (an e-mail address typed into All). People's details never reach storage.
 */
export function mayRemember(q: string, scope: Scope, openedGroup: SearchGroup | null): boolean {
  const t = q.trim();
  return t.length >= 2 && scope !== "Users" && openedGroup !== "Users" && !t.includes("@");
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Recent searches (newest first, max 5); anything unreadable or not allowed is dropped. Never throws. */
export function loadRecent(storage: StorageLike | null = browserStorage()): RecentSearch[] {
  try {
    const raw = storage?.getItem(RECENT_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter((x): x is RecentSearch => !!x && typeof x.q === "string" && SCOPES.includes(x.scope) && mayRemember(x.q, x.scope, null))
      .map((x) => ({ q: x.q.trim(), scope: x.scope }))
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** Adds a search to Recent (if allowed): newest first, no duplicates, max 5. Returns the list. Never throws. */
export function addRecent(q: string, scope: Scope, openedGroup: SearchGroup | null, storage: StorageLike | null = browserStorage()): RecentSearch[] {
  const cur = loadRecent(storage);
  if (!mayRemember(q, scope, openedGroup)) return cur;
  const t = q.trim().replace(/\s+/g, " ");
  const next = [{ q: t, scope }, ...cur.filter((r) => !(r.q.toLowerCase() === t.toLowerCase() && r.scope === scope))].slice(0, MAX_RECENT);
  try {
    storage?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage full / blocked: Recent is a convenience only */
  }
  return next;
}

/** Sign out: Recent is removed from this browser. Never throws. */
export function clearRecent(storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.removeItem(RECENT_KEY);
  } catch {
    /* blocked storage: nothing was stored */
  }
}
