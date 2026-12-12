/**
 * ADMIN-UX-2 · Screen 2 (owner decision 134): what the syllabus VERSION page shows, worked out from data the page already
 * reads — the version's nodes, the validation report (fn_syllabus_validate), the master tree and the read-only question
 * counts (version-counts.ts). Pure: no reads, no writes. The gate tests these rules directly.
 *
 * Owner rules carried here:
 *   - expected questions never show decimals: "~2", "<1", "2–3", "0"
 *   - "In bank" uses the SAME definition as the checks (published questions by canonical topic); when the count read
 *     failed it falls back to the checks' has / has-not
 *   - a unit has a lesson when any of its topics has one (the checks' "no published lesson" is per topic); topics linked
 *     to Current Affairs expect no lesson
 */
import { CONTENT_GAP_CODES, unitQuestions, unitsForTopic, type TopicRollup } from "@/lib/syllabus/editor-assist";
import type { SyllabusEditorNode, SyllabusIssue, SyllabusValidationReport } from "@/types/syllabus";

/** canonical node id → name, parent and level (TOPIC / SUBTOPIC / CONCEPT), from the master tree the page loads */
export type TaxLite = Record<string, { name: string; parent: string | null; level: string }>;

/** published questions per canonical topic and per subtopic; null = the count read failed (fall back to has / has-not) */
export type QuestionCounts = { byTopic: Record<string, number>; bySubtopic: Record<string, number> } | null;

// ---------------------------------------------------------------- numbers

const whole = (v: number) => Math.round(v);

/** One expected-questions value: "0", "<1", "2" (exact) or "~2" (estimate). Never a decimal. */
export function formatQ(v: number, estimate: boolean): string {
  if (!Number.isFinite(v) || v <= 0) return "0";
  if (v < 1) return "<1";
  return Number.isInteger(v) && !estimate ? String(v) : `~${whole(v)}`;
}

/** A unit's expected questions as shown in the table: "~2", "<1", "2–3"; null when unknown. */
export function unitExpected(n: SyllabusEditorNode): { mid: number; label: string; estimate: boolean } | null {
  const q = unitQuestions(n);
  if (!q) return null;
  const estimate = n.expected_questions_min === null && n.expected_questions_max === null;
  const mid = (q.low + q.high) / 2;
  if (q.low !== q.high && whole(q.low) !== whole(q.high)) return { mid, label: `${formatQ(q.low, false)}–${formatQ(q.high, false)}`, estimate };
  return { mid, label: formatQ(q.low === q.high ? q.low : mid, estimate || q.low !== q.high), estimate };
}

/** A total of expected questions (tabs, summary): always an estimate — "~23", "<1", "0". */
export const formatTotal = (v: number) => formatQ(v, true);

/** "9 Dec 2026" (India time, so server and browser agree) */
export function formatDay(iso: string | null): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(iso));
}

/** "Checked 12 Dec 2026, 14:05" (India time) — no run date is stored; this is when the checks ran on this page */
export function formatChecked(iso: string): string {
  const s = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    // IST-TIME: hourCycle "h23", never hour12 false (V8 would print "24:05" just after midnight IST)
    hourCycle: "h23",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
  return `Checked ${s}`;
}

/** "12 Dec, 14:05" (India time; hourCycle h23) — the draft's "last saved" */
export function formatSaved(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date(iso));
}

// ---------------------------------------------------------------- units

export type LessonState = "YES" | "NO" | "CA" | null;

export interface UnitView {
  id: string;
  topicIds: string[];
  subtopics: Array<{ id: string; name: string; questions: number | null }>;
  expected: ReturnType<typeof unitExpected>;
  /** published questions of the unit's topics; null = not counted (the count read failed) */
  inBank: number | null;
  /** false = the unit has no published questions; null = unknown */
  hasQuestions: boolean | null;
  lesson: LessonState;
  /** the intake's "uncertain" reason (the checks' UNCERTAIN_ITEM), when flagged */
  uncertain: string | null;
  hasError: boolean;
}

const gapTopics = (report: SyllabusValidationReport | null, code: (typeof CONTENT_GAP_CODES)[number]) =>
  new Set((report?.warnings ?? []).filter((w) => w.code === code && w.topic_id).map((w) => w.topic_id as string));

/** The unit's subtopics: those it links, the subtopic above a linked concept, or every subtopic of a linked topic. */
export function unitSubtopicIds(n: SyllabusEditorNode, tax: TaxLite, subtopicsOfTopic: Map<string, string[]>): string[] {
  const out: string[] = [];
  const add = (id: string) => {
    if (!out.includes(id)) out.push(id);
  };
  for (const m of n.mappings) {
    const t = tax[m.topic_id];
    if (!t) continue;
    if (t.level === "SUBTOPIC") add(m.topic_id);
    else if (t.level === "CONCEPT" && t.parent && tax[t.parent]?.level === "SUBTOPIC") add(t.parent);
    else if (t.level === "TOPIC") for (const s of subtopicsOfTopic.get(m.topic_id) ?? []) add(s);
  }
  return out;
}

export function subtopicsByTopic(tax: TaxLite): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const [id, t] of Object.entries(tax)) if (t.level === "SUBTOPIC" && t.parent) m.set(t.parent, [...(m.get(t.parent) ?? []), id]);
  for (const list of m.values()) list.sort((a, b) => tax[a].name.localeCompare(tax[b].name));
  return m;
}

/** The reason of an UNCERTAIN_ITEM warning ('"X" was flagged uncertain: reason'). */
export function uncertainReason(message: string): string {
  return /was flagged uncertain:\s*([\s\S]*)$/.exec(message)?.[1]?.trim() || message;
}

export function buildUnitViews(
  nodes: SyllabusEditorNode[],
  rollup: TopicRollup,
  tax: TaxLite,
  report: SyllabusValidationReport | null,
  caLinked: ReadonlySet<string>,
  counts: QuestionCounts,
): Map<string, UnitView> {
  const noQ = gapTopics(report, "TOPIC_NO_PUBLISHED_QUESTIONS");
  const noL = gapTopics(report, "TOPIC_NO_SERVABLE_DOCUMENTS");
  const uncertain = new Map((report?.warnings ?? []).filter((w) => w.code === "UNCERTAIN_ITEM" && w.node_id).map((w) => [w.node_id as string, uncertainReason(w.message)]));
  const errorNodes = new Set((report?.errors ?? []).map((e) => e.node_id).filter(Boolean) as string[]);
  const subOf = subtopicsByTopic(tax);
  const out = new Map<string, UnitView>();
  for (const n of nodes) {
    if (n.kind !== "UNIT") continue;
    const topicIds = [...new Set(n.mappings.map((m) => rollup[m.topic_id]?.topicId ?? m.topic_id))];
    const inBank = counts ? topicIds.reduce((a, t) => a + (counts.byTopic[t] ?? 0), 0) : null;
    const hasQuestions = !topicIds.length ? false : counts ? (inBank as number) > 0 : report ? topicIds.some((t) => !noQ.has(t)) : null;
    let lesson: LessonState = null;
    if (!topicIds.length) lesson = "NO";
    else if (report) lesson = topicIds.some((t) => !noL.has(t)) ? "YES" : topicIds.every((t) => caLinked.has(t)) ? "CA" : "NO";
    out.set(n.id, {
      id: n.id,
      topicIds,
      subtopics: unitSubtopicIds(n, tax, subOf).map((id) => ({ id, name: tax[id]?.name ?? "Subtopic", questions: counts ? counts.bySubtopic[id] ?? 0 : null })),
      expected: unitExpected(n),
      inBank,
      hasQuestions,
      lesson,
      uncertain: uncertain.get(n.id) ?? null,
      hasError: errorNodes.has(n.id),
    });
  }
  return out;
}

// ---------------------------------------------------------------- papers, tabs, rows

export type Row = { kind: "unit"; node: SyllabusEditorNode; depth: number } | { kind: "group"; node: SyllabusEditorNode; depth: number };

export interface Tab {
  /** the section's id, or "loose:<container>" for units that sit directly under a paper / the top level */
  key: string;
  section: SyllabusEditorNode | null;
  /** where "+ Add unit" adds (the section, or the paper / top level for loose units) */
  addTo: string | null;
  title: string;
  rows: Row[];
  units: number;
  expected: number;
  known: boolean;
}

export interface PaperGroup {
  key: string;
  paper: SyllabusEditorNode | null;
  title: string;
  tabs: Tab[];
}

const byOrder = (a: SyllabusEditorNode, b: SyllabusEditorNode) => a.display_order - b.display_order || a.title.localeCompare(b.title);

/**
 * Papers → section tabs → rows. One paper (or none): one group, and the paper picker stays hidden. Units directly under
 * a paper or the top level get a "loose" tab; sub-sections become grey group rows inside their section's table.
 */
export function buildLayout(nodes: SyllabusEditorNode[]): PaperGroup[] {
  const kids = new Map<string | null, SyllabusEditorNode[]>();
  for (const n of nodes) kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n]);
  for (const list of kids.values()) list.sort(byOrder);
  const rowsUnder = (id: string, depth: number): Row[] =>
    (kids.get(id) ?? []).flatMap((c): Row[] =>
      c.kind === "UNIT" ? [{ kind: "unit", node: c, depth }] : c.kind === "SECTION" ? [{ kind: "group", node: c, depth }, ...rowsUnder(c.id, depth + 1)] : [],
    );
  const tally = (rows: Row[]) => {
    let expected = 0;
    let known = false;
    let units = 0;
    for (const r of rows) {
      if (r.kind !== "unit") continue;
      units++;
      const q = unitExpected(r.node);
      if (q) {
        expected += q.mid;
        known = true;
      }
    }
    return { units, expected, known };
  };
  const tabsFor = (containers: Array<string | null>): Tab[] => {
    const tabs: Tab[] = [];
    for (const c of containers) {
      for (const s of (kids.get(c) ?? []).filter((n) => n.kind === "SECTION")) {
        const rows = rowsUnder(s.id, 0);
        tabs.push({ key: s.id, section: s, addTo: s.id, title: s.title, rows, ...tally(rows) });
      }
    }
    for (const c of containers) {
      const loose = (kids.get(c) ?? []).filter((n) => n.kind === "UNIT").map((node): Row => ({ kind: "unit", node, depth: 0 }));
      if (loose.length) tabs.push({ key: `loose:${c ?? "root"}`, section: null, addTo: c, title: "Other units", rows: loose, ...tally(loose) });
    }
    return tabs;
  };
  const papers = (kids.get(null) ?? []).filter((n) => n.kind === "PAPER");
  if (papers.length <= 1) {
    const p = papers[0] ?? null;
    return [{ key: p?.id ?? "root", paper: p, title: p?.title ?? "", tabs: tabsFor(p ? [p.id, null] : [null]) }];
  }
  const groups: PaperGroup[] = papers.map((p) => ({ key: p.id, paper: p, title: p.title, tabs: tabsFor([p.id]) }));
  const rootTabs = tabsFor([null]);
  if (rootTabs.length) groups.push({ key: "root", paper: null, title: "Not in a paper", tabs: rootTabs });
  return groups;
}

// ---------------------------------------------------------------- summary strip

export interface Summary {
  sections: number;
  units: number;
  subtopics: number;
  /** "~103"; null when no unit has an expected count */
  questionsPerPaper: string | null;
  noQuestions: number | null;
  noLesson: number | null;
}

export function buildSummary(nodes: SyllabusEditorNode[], views: Map<string, UnitView>, hasReport: boolean): Summary {
  const units = nodes.filter((n) => n.kind === "UNIT");
  const papers = Math.max(1, nodes.filter((n) => n.kind === "PAPER" && !n.parent_id).length);
  let total = 0;
  let known = false;
  for (const u of units) {
    const q = unitExpected(u);
    if (q) {
      total += q.mid;
      known = true;
    }
  }
  const vs = [...views.values()];
  const anyQKnown = vs.every((v) => v.hasQuestions !== null);
  return {
    // top-level sections (the tabs); sub-sections are rows inside them
    sections: nodes.filter((n) => n.kind === "SECTION" && !(n.parent_id && nodes.some((p) => p.id === n.parent_id && p.kind === "SECTION"))).length,
    units: units.length,
    subtopics: new Set(vs.flatMap((v) => v.subtopics.map((s) => s.id))).size,
    questionsPerPaper: known ? formatTotal(total / papers) : null,
    noQuestions: anyQKnown ? vs.filter((v) => v.hasQuestions === false).length : null,
    noLesson: hasReport ? vs.filter((v) => v.lesson === "NO").length : null,
  };
}

// ---------------------------------------------------------------- checks

export type CheckKind = "ERROR" | "LOOK" | "NO_QUESTIONS" | "NO_LESSON";

export interface CheckItem {
  key: string;
  kind: CheckKind;
  /** the unit (or other node) "Go to unit" selects; null when it cannot be placed */
  nodeId: string | null;
  name: string;
  reason: string;
  /** the first sentence, trimmed; equal to reason when nothing was cut */
  short: string;
}

const SHORT_MAX = 140;

/** The first sentence, at most 140 characters (cut at a word, with "…"). */
export function shortReason(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  let s = m ? m[1] : t;
  if (s.length > SHORT_MAX) s = `${s.slice(0, SHORT_MAX).replace(/\s+\S*$/, "")}…`;
  return s;
}

/** The message without the name it starts with ('Topic "X" has …' → 'Has …'). */
export function reasonOf(message: string): string {
  let r = message.trim();
  if (/was flagged uncertain:/.test(r)) r = uncertainReason(r);
  else r = r.replace(/^(Topic|Unit|Section|Paper)?\s*"[^"]+"\s*/i, "");
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : message;
}

const quotedName = (message: string) => /"([^"]+)"/.exec(message)?.[1] ?? null;

export function buildChecks(
  nodes: SyllabusEditorNode[],
  rollup: TopicRollup,
  report: SyllabusValidationReport | null,
  views: Map<string, UnitView>,
): Record<CheckKind, CheckItem[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const place = (w: SyllabusIssue): string | null =>
    w.node_id && byId.has(w.node_id) ? w.node_id : w.topic_id ? unitsForTopic(nodes, rollup, w.topic_id)[0] ?? null : null;
  const item = (kind: CheckKind, w: SyllabusIssue, i: number): CheckItem => {
    const nodeId = place(w);
    const reason = reasonOf(w.message);
    return { key: `${kind}-${w.code}-${i}`, kind, nodeId, name: (nodeId && byId.get(nodeId)?.title) || quotedName(w.message) || "Syllabus", reason, short: shortReason(reason) };
  };
  const gap = new Set<string>(CONTENT_GAP_CODES);
  const unitItem = (kind: CheckKind, v: UnitView, reason: string): CheckItem => ({ key: `${kind}-${v.id}`, kind, nodeId: v.id, name: byId.get(v.id)?.title ?? "Unit", reason, short: reason });
  const order = (a: CheckItem, b: CheckItem) => a.name.localeCompare(b.name);
  const vs = [...views.values()];
  return {
    ERROR: (report?.errors ?? []).map((e, i) => item("ERROR", e, i)),
    LOOK: (report?.warnings ?? [])
      .filter((w) => !(gap.has(w.code) && w.topic_id))
      .map((w, i) => item("LOOK", w, i))
      .sort(order),
    NO_QUESTIONS: vs.filter((v) => v.hasQuestions === false).map((v) => unitItem("NO_QUESTIONS", v, v.topicIds.length ? "No published questions for its topics yet." : "No topics linked yet.")).sort(order),
    NO_LESSON: vs.filter((v) => v.lesson === "NO").map((v) => unitItem("NO_LESSON", v, v.topicIds.length ? "No published lesson for its topics yet." : "No topics linked yet.")).sort(order),
  };
}
