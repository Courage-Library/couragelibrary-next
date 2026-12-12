/**
 * ADMIN-UX-4 (/admin/coverage, approved design admin-coverage-v2) — pure view logic, no React, no env: the gate loads
 * it directly. The counts themselves come from lib/learning/coverage.ts (computeCoverage), untouched.
 *   - sectionsFromSyllabus: each mapped master node → the nearest SECTION (else PAPER) of the published syllabus;
 *     a node mapped from two sections is listed under both (owner, 13 Dec 2026); the cards keep the unique totals
 *   - groupBySection: one tab per section with "published / total"; nodes in no section → "Other topics"
 *   - filterRows / sortRows: Missing (default) · Published · All + search; high yield first, then master order
 *   - priorityLabel: the five labels of the syllabus version page; "—" when there is no weightage
 *   - formatIst: India time, hourCycle h23 (never "24:xx")
 */
import type { CoverageRow } from "./coverage";

export interface SyllabusNodeLite {
  id: string;
  parent_node_id: string | null;
  node_kind: string;
  raw_title: string;
  display_order: number;
  exam_syllabus_canonical_mappings: Array<{ canonical_node_id: string | null }> | null;
}

export interface CoverageSection {
  key: string;
  title: string;
  order: number;
  nodeIds: string[];
}

export interface SectionTab {
  key: string;
  title: string;
  rows: CoverageRow[];
  published: number;
  total: number;
}

export type CoverageFilter = "missing" | "published" | "all";

export const PAGE_ROWS = 15;
export const OTHER_KEY = "other";
export const ALL_KEY = "all";

export const PRIORITY_LABEL: Record<string, string> = { HIGH_YIELD: "High yield", CORE: "Core", MODERATE: "Moderate", LOW: "Low", OPTIONAL: "Optional" };
const WEIGHT_ORDER = ["HIGH_YIELD", "CORE", "MODERATE", "LOW", "OPTIONAL"];

export function priorityLabel(tier: string | null): string {
  return tier && PRIORITY_LABEL[tier] ? PRIORITY_LABEL[tier] : "—";
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const slugKey = (s: string) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";

export function sectionsFromSyllabus(nodes: SyllabusNodeLite[]): CoverageSection[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const nearest = (n: SyllabusNodeLite): SyllabusNodeLite | null => {
    let paper: SyllabusNodeLite | null = null;
    for (let cur: SyllabusNodeLite | undefined = n, i = 0; cur && i < 12; cur = cur.parent_node_id ? byId.get(cur.parent_node_id) : undefined, i++) {
      if (cur.node_kind === "SECTION") return cur;
      if (cur.node_kind === "PAPER" && !paper) paper = cur;
    }
    return paper;
  };
  const out = new Map<string, CoverageSection & { seen: Set<string> }>();
  for (const n of nodes) {
    const ids = (n.exam_syllabus_canonical_mappings ?? []).map((m) => m.canonical_node_id).filter((x): x is string => Boolean(x));
    if (!ids.length) continue;
    const s = nearest(n);
    if (!s) continue;
    // the same section in two published versions (tiers) is one tab: merged by its title
    const key = slugKey(s.raw_title);
    if (!out.has(key)) out.set(key, { key, title: s.raw_title.trim(), order: s.display_order, nodeIds: [], seen: new Set() });
    const sec = out.get(key)!;
    sec.order = Math.min(sec.order, s.display_order);
    for (const id of ids) {
      if (sec.seen.has(id)) continue;
      sec.seen.add(id);
      sec.nodeIds.push(id);
    }
  }
  return [...out.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title)).map(({ key, title, order, nodeIds }) => ({ key, title, order, nodeIds }));
}

export function groupBySection(rows: CoverageRow[], sections: CoverageSection[]): SectionTab[] {
  const byNode = new Map(rows.map((r) => [r.nodeId, r]));
  const placed = new Set<string>();
  const tab = (key: string, title: string, list: CoverageRow[]): SectionTab => ({ key, title, rows: list, published: list.filter((r) => r.en).length, total: list.length });
  const tabs: SectionTab[] = [];
  for (const s of sections) {
    const list = s.nodeIds.map((id) => byNode.get(id)).filter((r): r is CoverageRow => Boolean(r));
    if (!list.length) continue;
    list.forEach((r) => placed.add(r.nodeId));
    tabs.push(tab(s.key === OTHER_KEY || s.key === ALL_KEY ? `${s.key}-section` : s.key, s.title, list));
  }
  const rest = rows.filter((r) => !placed.has(r.nodeId));
  if (!tabs.length) return rows.length ? [tab(ALL_KEY, "All topics", rows)] : [];
  if (rest.length) tabs.push(tab(OTHER_KEY, "Other topics", rest));
  return tabs;
}

const rank = (t: string | null) => (t && WEIGHT_ORDER.includes(t) ? WEIGHT_ORDER.indexOf(t) : WEIGHT_ORDER.length);

/** High yield first, then Core … Optional, then no weightage; within a tier, master order. */
export function sortRows(rows: CoverageRow[]): CoverageRow[] {
  return [...rows].sort((a, b) => rank(a.weightageTier) - rank(b.weightageTier) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function filterRows(rows: CoverageRow[], filter: CoverageFilter, query: string): CoverageRow[] {
  const words = norm(query).split(" ").filter(Boolean);
  return sortRows(
    rows.filter((r) => {
      if (filter === "missing" && r.en) return false;
      if (filter === "published" && !r.en) return false;
      const hay = norm(`${r.name} ${priorityLabel(r.weightageTier)}`);
      return words.every((w) => hay.includes(w));
    }),
  );
}

export function filterCounts(rows: CoverageRow[]): Record<CoverageFilter, number> {
  const published = rows.filter((r) => r.en).length;
  return { missing: rows.length - published, published, all: rows.length };
}

export const missingHighYield = (rows: CoverageRow[]) => rows.filter((r) => !r.en && r.weightageTier === "HIGH_YIELD").length;

/** "4 Dec 2026, 06:09 IST" — India time; hourCycle h23, never the 12-hour-off option (some V8 builds print "24:05" after midnight). */
export function formatIst(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const s = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(d);
  return `${s} IST`;
}

/** "12%" — whole percent unless it is under 1 and not 0 ("0.7%"). */
export function percentLabel(p: number): string {
  return p > 0 && p < 1 ? `${p}%` : `${Math.round(p)}%`;
}
