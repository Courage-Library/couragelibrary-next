/**
 * ADMIN-UX-7 (Admin › Exams › Notes, approved design 142) — pure view logic, no React, no env: the gate loads it directly.
 *   - per topic and language a status: Missing · Draft · Published, and for Hindi "After English" while the English note
 *     is not published (Hindi is written from the published English note)
 *   - one list state per topic for the filter chips (mutually exclusive): Draft (a draft in either language) · Missing
 *     (something still to write: no English note, or English published and no Hindi) · Published (both published)
 *   - the row button: Write (no English) · Write Hindi (English published, no Hindi) · Open (anything else)
 *   - progress per language: published of total topics, plus drafts
 *   - sections: the exam's syllabus sections (the same split as Coverage & launch: lib/learning/coverage-view.ts)
 *   - order: high yield first, then Core … Optional, then no weightage; within a tier, master order
 *   - the Hindi prompt: the rendered prompt + the published English note to translate (built here, in the browser;
 *     the server action and the template are unchanged)
 */
import { PRIORITY_LABEL, type CoverageSection } from "@/lib/learning/coverage-view";

export type NoteLang = "en" | "hi";
export type LangStatus = "missing" | "draft" | "published" | "after-english";
export type NotesFilter = "missing" | "draft" | "published" | "all";

export interface NoteTopic {
  nodeId: string;
  name: string;
  /** hierarchy_path: master order */
  path: string;
  weightageTier: string | null;
  /** master-tree ancestors, top first (the node itself not included) */
  pathNames: string[];
  expMin: number | null;
  expMax: number | null;
}

export interface NoteVersionRow {
  id: string;
  nodeId: string;
  language: NoteLang;
  version: number;
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  title: string;
  publishedAt: string | null;
  updatedAt: string;
}

export interface TopicNotes {
  en: { status: LangStatus; draft: NoteVersionRow | null; published: NoteVersionRow | null };
  hi: { status: LangStatus; draft: NoteVersionRow | null; published: NoteVersionRow | null };
}

export const FILTERS: Array<{ key: NotesFilter; label: string }> = [
  { key: "missing", label: "Missing" },
  { key: "draft", label: "Draft" },
  { key: "published", label: "Published" },
  { key: "all", label: "All" },
];

export const STATUS_LABEL: Record<LangStatus, string> = { missing: "Missing", draft: "Draft", published: "Published", "after-english": "After English" };

export const HINDI_LOCKED_REASON = "Hindi opens once the English note is published: the Hindi note is written from it.";
export const PUBLISH_CONFIRM = "Students will see this note on the topic page.";

const WEIGHT_ORDER = ["HIGH_YIELD", "CORE", "MODERATE", "LOW", "OPTIONAL"];
const rank = (t: string | null) => (t && WEIGHT_ORDER.includes(t) ? WEIGHT_ORDER.indexOf(t) : WEIGHT_ORDER.length);
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

export function notesFor(nodeId: string, rows: NoteVersionRow[]): TopicNotes {
  const pick = (lang: NoteLang, status: "DRAFT" | "PUBLISHED") =>
    rows.filter((r) => r.nodeId === nodeId && r.language === lang && r.status === status).sort((a, b) => b.version - a.version)[0] ?? null;
  const side = (lang: NoteLang) => {
    const draft = pick(lang, "DRAFT");
    const published = pick(lang, "PUBLISHED");
    return { draft, published, status: (draft ? "draft" : published ? "published" : "missing") as LangStatus };
  };
  const en = side("en");
  const hi = side("hi");
  // Hindi is written from the published English note; a Hindi row already there still shows as it is
  if (!en.published && hi.status === "missing") hi.status = "after-english";
  return { en, hi };
}

export function listState(n: TopicNotes): Exclude<NotesFilter, "all"> {
  if (n.en.draft || n.hi.draft) return "draft";
  if (n.en.published && n.hi.published) return "published";
  return "missing";
}

export function rowAction(n: TopicNotes): { label: "Write" | "Write Hindi" | "Open"; lang: NoteLang } {
  if (n.en.status === "missing") return { label: "Write", lang: "en" };
  if (n.en.status === "published" && (n.hi.status === "missing" || n.hi.status === "after-english")) return { label: "Write Hindi", lang: "hi" };
  return { label: "Open", lang: n.en.status === "draft" || !n.en.published ? "en" : n.hi.draft ? "hi" : "en" };
}

export function progress(topics: NoteTopic[], rows: NoteVersionRow[], lang: NoteLang): { published: number; drafts: number; total: number } {
  let published = 0;
  let drafts = 0;
  for (const t of topics) {
    const s = notesFor(t.nodeId, rows)[lang];
    if (s.published) published++;
    if (s.draft) drafts++;
  }
  return { published, drafts, total: topics.length };
}

export interface NotesTab {
  key: string;
  title: string;
  topics: NoteTopic[];
  published: number;
  total: number;
}

/** One tab per syllabus section ("published / total" = English published); topics in no section → "Other topics". */
export function notesTabs(topics: NoteTopic[], sections: CoverageSection[], rows: NoteVersionRow[]): NotesTab[] {
  const byNode = new Map(topics.map((t) => [t.nodeId, t]));
  const placed = new Set<string>();
  const tab = (key: string, title: string, list: NoteTopic[]): NotesTab => ({
    key,
    title,
    topics: list,
    published: list.filter((t) => notesFor(t.nodeId, rows).en.published).length,
    total: list.length,
  });
  const tabs: NotesTab[] = [];
  for (const s of sections) {
    const list = s.nodeIds.map((id) => byNode.get(id)).filter((t): t is NoteTopic => Boolean(t));
    if (!list.length) continue;
    list.forEach((t) => placed.add(t.nodeId));
    tabs.push(tab(s.key === "other" || s.key === "all" ? `${s.key}-section` : s.key, s.title, list));
  }
  const rest = topics.filter((t) => !placed.has(t.nodeId));
  if (!tabs.length) return topics.length ? [tab("all", "All topics", topics)] : [];
  if (rest.length) tabs.push(tab("other", "Other topics", rest));
  return tabs;
}

export function sortTopics(topics: NoteTopic[]): NoteTopic[] {
  return [...topics].sort((a, b) => rank(a.weightageTier) - rank(b.weightageTier) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function filterTopics(topics: NoteTopic[], rows: NoteVersionRow[], filter: NotesFilter, query: string): NoteTopic[] {
  const words = norm(query).split(" ").filter(Boolean);
  return sortTopics(
    topics.filter((t) => {
      if (filter !== "all" && listState(notesFor(t.nodeId, rows)) !== filter) return false;
      const hay = norm(`${t.name} ${t.pathNames.join(" ")} ${t.weightageTier ? (PRIORITY_LABEL[t.weightageTier] ?? "") : ""}`);
      return words.every((w) => hay.includes(w));
    }),
  );
}

export function filterCounts(topics: NoteTopic[], rows: NoteVersionRow[]): Record<NotesFilter, number> {
  const out: Record<NotesFilter, number> = { missing: 0, draft: 0, published: 0, all: topics.length };
  for (const t of topics) out[listState(notesFor(t.nodeId, rows))]++;
  return out;
}

/** "2–3", "4", or "—" (no expected number in the syllabus). */
export function expLabel(t: Pick<NoteTopic, "expMin" | "expMax">): string {
  const lo = t.expMin ?? t.expMax;
  const hi = t.expMax ?? t.expMin;
  if (lo === null || hi === null) return "—";
  return lo === hi ? String(hi) : `${Math.min(lo, hi)}–${Math.max(lo, hi)}`;
}

/** The section a topic sits in (the first one, in section order), for the editor's meta line. */
export function sectionOf(nodeId: string, sections: CoverageSection[]): string | null {
  return sections.find((s) => s.nodeIds.includes(nodeId))?.title ?? null;
}

/**
 * The Hindi prompt: the rendered prompt, then the published English note it must translate. Same answer format
 * (the English note's JSON shape), the text in Hindi.
 */
export function hindiPrompt(basePrompt: string, english: { meta: unknown; blocks: unknown[] }, contract: string): string {
  const note = JSON.stringify({ contract, meta: english.meta, blocks: english.blocks }, null, 2);
  return [
    basePrompt.trimEnd(),
    "",
    "---",
    "HINDI VERSION. The English note below is already published. Write the same note in Hindi (Devanagari):",
    "- translate every text; keep the same blocks in the same order, with the same ids and types;",
    "- keep numbers, formulas and proper names correct; add nothing and leave nothing out;",
    "- answer with ONE JSON object in exactly the same shape as the English note (the same \"contract\" value).",
    "",
    "PUBLISHED ENGLISH NOTE:",
    note,
  ].join("\n");
}
