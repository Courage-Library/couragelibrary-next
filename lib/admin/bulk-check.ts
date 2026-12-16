/**
 * BULK-IMPORTER-2 (decision 157) — the bulk importer's CHECK step, pure and client-safe (no data access, no React).
 * Gate: scripts/test_bulk_importer2.cjs (BULK-IMPORTER-2).
 *
 * The truth about a row is the SERVER's: the page runs the existing importBulkQuestionsAction(rows, "dry-run") — the same
 * 5 gates as the import, zero writes — and this module only reads its per-row messages:
 *   - "Already in bank"  = Gate 5 rejected it as a duplicate of a question in the bank (exact, or near ≥ 0.85; an exact
 *                          copy under another topic of the same exam too — IMPORTER-POLISH-A)
 *   - "Repeated in this CSV" = Gate 5 rejected it as a copy of an earlier row of the same CSV, or it will (markRepeats)
 *   - "To fix"           = any other rejection (topic not found, a schema / security / provenance rule …)
 *   - "Ready"            = accepted (a 0.70–0.85 near-duplicate is only a WARNING: it imports, as today — owner #3)
 * Owner #2: ALL rows are still sent to the import, so Gate 5 rejects the duplicates and records them in the batch's
 * gate report; the page only LABELS them "will be skipped". Nothing here changes what the server imports.
 */

import { normalizeTaxonomyName } from "@/lib/taxonomy/normalize";

export type RowStatus = "ready" | "inBank" | "repeat" | "problem";

export interface RowCheck {
  status: RowStatus;
  /** false = the server could not find the topic in the section (Pick fixes it in the browser); null = not decided */
  topicFound: boolean | null;
  /** the server's reasons (gate prefixes kept; the page shows them through plainMessage) */
  reasons: string[];
  warnings: string[];
}

/** one "Row N: …" line of the action's errors / warnings → [N, text] */
export function splitRowLine(line: string): [number, string] | null {
  const m = /^Row (\d+): ([\s\S]*)$/.exec(String(line ?? ""));
  return m ? [Number(m[1]), m[2]] : null;
}

/** a row's joined gate messages → one message per gate entry (the action joins them with spaces) */
export function splitGateMessages(text: string): string[] {
  const t = String(text ?? "").trim();
  if (!t) return [];
  if (!t.startsWith("[GATE_")) return [t];
  return t.split(/ (?=\[GATE_\d_[A-Z_]+\] )/).map((s) => s.trim()).filter(Boolean);
}

const BANK_DUP = /^\[GATE_5_ANTI_DUPLICATE\] (Exact duplicate of existing question version|Near-duplicate \(\d\.\d\d\) of existing version)/;
const CSV_DUP = /^\[GATE_5_ANTI_DUPLICATE\] (Exact duplicate of batch item|Near-duplicate \(\d\.\d\d\) of batch item)/;
const SKIPPED = /^\[GATE_5_ANTI_DUPLICATE\] Skipped: earlier gate failed\.$/;
const TOPIC_MISSING = /^Topic '.*' (not found|is ambiguous)/;

/** The dry-run's answer for ONE row (its error text and warning text, either may be empty). */
export function classifyRow(errorText: string, warningText = ""): RowCheck {
  const errors = splitGateMessages(errorText).filter((m) => !SKIPPED.test(m));
  const warnings = splitGateMessages(warningText);
  const topicFound = errors.some((m) => TOPIC_MISSING.test(m)) ? false : true;
  if (errors.length === 0) return { status: "ready", topicFound, reasons: [], warnings };
  const other = errors.filter((m) => !BANK_DUP.test(m) && !CSV_DUP.test(m));
  const status: RowStatus = other.length > 0 ? "problem" : errors.some((m) => BANK_DUP.test(m)) ? "inBank" : "repeat";
  return { status, topicFound, reasons: errors, warnings };
}

/**
 * The dry-run results of one slice → a RowCheck per row of that slice. The action numbers rows from 1 inside the slice it
 * received; a row it does not mention was accepted.
 */
export function checksForSlice(sliceLength: number, errors: string[], warnings: string[] = []): RowCheck[] {
  const err = new Map<number, string>();
  const warn = new Map<number, string>();
  for (const l of errors ?? []) {
    const p = splitRowLine(l);
    if (p) err.set(p[0], p[1]);
  }
  for (const l of warnings ?? []) {
    const p = splitRowLine(l);
    if (p) warn.set(p[0], p[1]);
  }
  return Array.from({ length: sliceLength }, (_, i) => classifyRow(err.get(i + 1) ?? "", warn.get(i + 1) ?? ""));
}

/**
 * The server's duplicate key of a wording (SQL fn_question_stem_checksum before the hash: case, punctuation and spacing do
 * not count; decimal points do). Only for a LABEL: the import decides with the database's own checksum.
 * Gate IMPORTER-POLISH-A compares the two rules.
 */
export function stemKey(stem: string): string {
  return String(stem ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[!"#$&'(),:;?@[\]\\_`{|}~“”‘’«»…–—·।॥]/g, " ")
    .replace(/(^|[^0-9])\.|\.([^0-9]|$)/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

/** a CSV row's question = its exam + its wording + its figures (the names of our images it uses) */
function questionKey(r: Record<string, string>): string {
  const wording = stemKey(r.question_text ?? "");
  if (!wording) return "";
  const names = (s: string | undefined) => [...String(s ?? "").matchAll(/([0-9a-f]{64})\.webp/g)].map((m) => m[1]).sort();
  const optionImages = /^(image|mixed)$/i.test(String(r.options_type ?? "").trim()) ? names(r.options) : [];
  return JSON.stringify([String(r.category_id ?? "").trim().toLowerCase(), wording, names(r.question_image), optionImages]);
}

/**
 * The check runs in slices and by topic, so it cannot see a copy in another slice or under another topic of the same CSV;
 * the import can (the earlier row is a draft by then) and refuses it. Label those rows now. Only a row that will import
 * counts as the earlier one.
 */
export function markRepeats(checks: ReadonlyArray<RowCheck>, rows: ReadonlyArray<Record<string, string>>): RowCheck[] {
  const first = new Map<string, number>();
  return checks.map((c, i) => {
    const key = c.status === "ready" ? questionKey(rows[i] ?? {}) : "";
    if (!key) return c;
    const earlier = first.get(key);
    if (earlier === undefined) {
      first.set(key, i);
      return c;
    }
    return { ...c, status: "repeat" as const, reasons: [`Same question as row ${earlier + 1} of this CSV.`] };
  });
}

export interface ImportCounts {
  /** rows the checks accept (they import) */
  ready: number;
  /** rows the checks reject (still sent; the server skips them) */
  skipped: number;
  inBank: number;
  repeat: number;
  problem: number;
}

export function countChecks(checks: ReadonlyArray<RowCheck | null | undefined>): ImportCounts {
  const c = { ready: 0, skipped: 0, inBank: 0, repeat: 0, problem: 0 };
  for (const r of checks) {
    if (!r) continue;
    if (r.status === "ready") c.ready += 1;
    else {
      c.skipped += 1;
      c[r.status] += 1;
    }
  }
  return c;
}

/** "Import N as drafts" + "M will be skipped by checks" (owner #2) */
export function importLabel(c: Pick<ImportCounts, "ready" | "skipped">): { button: string; note: string | null } {
  return { button: `Import ${c.ready} as drafts`, note: c.skipped > 0 ? `${c.skipped} will be skipped by checks` : null };
}

// ------------------------------------------------------------------ answer spread + explanations (warnings only)

export type Letter = "A" | "B" | "C" | "D";
export interface SpreadCheck {
  counts: Record<Letter, number>;
  /** a warning, never a block: one letter holds more than 40 % of the answers, or a letter is never the answer */
  warn: boolean;
}
/** below this many rows the spread is shown without a verdict (too few to judge) */
export const SPREAD_MIN_ROWS = 8;

export function answerSpread(rows: ReadonlyArray<Record<string, string>>): SpreadCheck {
  const counts: Record<Letter, number> = { A: 0, B: 0, C: 0, D: 0 };
  let n = 0;
  for (const r of rows) {
    const k = String(r.correct_answer ?? "").trim().toUpperCase();
    if (k === "A" || k === "B" || k === "C" || k === "D") {
      counts[k] += 1;
      n += 1;
    }
  }
  if (n < SPREAD_MIN_ROWS) return { counts, warn: false };
  const max = Math.max(counts.A, counts.B, counts.C, counts.D);
  const missing = (["A", "B", "C", "D"] as const).some((k) => counts[k] === 0);
  return { counts, warn: max / n > 0.4 || missing };
}

export function explanationCheck(rows: ReadonlyArray<Record<string, string>>): { have: number; total: number; warn: boolean } {
  const have = rows.filter((r) => String(r.explanation ?? "").trim().length > 0).length;
  return { have, total: rows.length, warn: have < rows.length };
}

// ------------------------------------------------------------------ topics (the importer's own rule, read-only)

export interface TopicRef {
  id: string;
  name: string;
  slug: string;
  /** the topic's other names in the master tree */
  aliases?: string[];
}

/**
 * the importer's matching rule (question-taxonomy-resolver resolveByReferences): id, slug or name, case-insensitive; when
 * none matches, the name or another name of the topic without case, punctuation and "&" / "and" (IMPORTER-POLISH-A).
 * Two topics → null: the person picks.
 */
export function matchTopic(ref: string, topics: ReadonlyArray<TopicRef>): TopicRef | null {
  const r = String(ref ?? "").trim();
  if (!r) return null;
  const lower = r.toLowerCase();
  let hits = topics.filter((t) => t.id === r || t.slug.toLowerCase() === lower || t.name.toLowerCase() === lower);
  if (hits.length === 0) {
    const wanted = normalizeTaxonomyName(r);
    if (wanted) hits = topics.filter((t) => [t.name, ...(t.aliases ?? [])].some((n) => normalizeTaxonomyName(n) === wanted));
  }
  return hits.length === 1 ? hits[0] : null;
}

/** the CSV's own topic text when it differs from the matched topic's name ("Time and Work" → Time & Work); else null */
export function topicWrittenAs(ref: string, topic: TopicRef | null): string | null {
  const r = String(ref ?? "").trim();
  return topic && r && r !== topic.id && r.toLowerCase() !== topic.name.toLowerCase() && r.toLowerCase() !== topic.slug.toLowerCase() ? r : null;
}

const norm = (s: string) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9ऀ-ॿ]+/g, " ")
    .trim();

/** the closest topics to a name the server did not find — only an ORDER for the Pick list; the person decides */
export function closestTopics(ref: string, topics: ReadonlyArray<TopicRef>, k = 3): TopicRef[] {
  const want = new Set(norm(ref).split(" ").filter((w) => w.length > 1));
  if (want.size === 0) return [];
  return topics
    .map((t) => {
      const have = norm(t.name).split(" ").filter((w) => w.length > 1);
      const common = have.filter((w) => want.has(w)).length;
      return { t, score: common / Math.max(want.size, have.length || 1) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name))
    .slice(0, k)
    .map((x) => x.t);
}

// ------------------------------------------------------------------ CSV writer (a Pick must survive "Edit CSV")

const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** rows → CSV text in the given column order, every cell quoted (lib/admin/csv-parser reads it back unchanged) */
export function toCsv(fields: ReadonlyArray<string>, rows: ReadonlyArray<Record<string, string>>): string {
  return [fields.map(cell).join(","), ...rows.map((r) => fields.map((f) => cell(r[f])).join(","))].join("\n");
}

/** a Pick: the CSV with ONE row's topic replaced (browser only — the master tree is never written) */
export function withTopic(fields: ReadonlyArray<string>, rows: ReadonlyArray<Record<string, string>>, index: number, topicName: string): string {
  return toCsv(fields, rows.map((r, i) => (i === index ? { ...r, topic: topicName } : r)));
}

// ------------------------------------------------------------------ recent imports

export interface ImportBatchRow {
  id: string;
  createdAt: string;
  /** the importer's id — grouping only; never leaves the server (RecentImport has no `who`) */
  who: string;
  mine: boolean;
  examTitle: string;
  sectionName: string;
  total: number;
  approved: number;
}

export interface RecentImport {
  key: string;
  /** the newest batch's time */
  at: string;
  examTitle: string;
  sectionName: string;
  count: number;
  approved: number;
  batchIds: string[];
  mine: boolean;
}

/** two batches belong to one import when the same person imported the same exam + section within this many minutes */
export const IMPORT_WINDOW_MIN = 10;

/** batches (any order) → imports, newest first (owner #5: ~10-minute grouping) */
export function groupImports(rows: ReadonlyArray<ImportBatchRow>): RecentImport[] {
  const sorted = [...rows].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const out: Array<RecentImport & { who: string; oldest: number }> = [];
  for (const r of sorted) {
    const t = Date.parse(r.createdAt);
    const g = out.find((x) => x.who === r.who && x.examTitle === r.examTitle && x.sectionName === r.sectionName && x.oldest - t <= IMPORT_WINDOW_MIN * 60_000 && x.oldest - t >= 0);
    if (g) {
      g.count += r.total;
      g.approved += r.approved;
      g.batchIds.push(r.id);
      g.oldest = t;
    } else {
      out.push({ key: r.id, at: r.createdAt, examTitle: r.examTitle, sectionName: r.sectionName, count: r.total, approved: r.approved, batchIds: [r.id], mine: r.mine, who: r.who, oldest: t });
    }
  }
  return out.map(({ key, at, examTitle, sectionName, count, approved, batchIds, mine }) => ({ key, at, examTitle, sectionName, count, approved, batchIds, mine }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Review's ?batch=<id>,<id>… → at most 50 distinct well-formed ids (anything else is ignored) */
export function parseBatchParam(raw: string | string[] | undefined): string[] {
  const s = Array.isArray(raw) ? raw[0] : raw;
  return [...new Set(String(s ?? "").split(",").map((x) => x.trim()).filter((x) => UUID.test(x)))].slice(0, 50);
}

/** the Review address for one import (Review shows exactly these batches) */
export function reviewBatchHref(batchIds: ReadonlyArray<string>): string {
  return `/admin/questions/review?batch=${batchIds.slice(0, 50).join(",")}`;
}
