/**
 * IMPORTER-STEP3-LAYOUT (decision 127) — how step 3 of the bulk importer SHOWS the rows' problems: the same problem on many
 * rows is named once, in the import bar (mockup v2: no banner). Pure and client-safe. Gate: scripts/test_importer_step3_layout.cjs.
 *
 * The truth stays where it was: lib/admin/bulk-check.ts (the server's dry-run), the page's CSV check and the image markers.
 * This module only NAMES their messages: it never adds, drops or changes a problem, and it decides nothing about the import.
 * A message it does not know keeps its own words and is grouped only with the very same message.
 */
import type { ImportCounts, RowStatus } from "@/lib/admin/bulk-check";

export interface RowFacts {
  /** row index in the CSV (0 = the first question) */
  index: number;
  status: RowStatus | null;
  /** the row's messages as the checks wrote them ("[GATE_1_SCHEMA] …", "Row 5: …") */
  reasons: ReadonlyArray<string>;
  /** IMAGE-SLOTS: the row's open image markers */
  marker: { texts: ReadonlyArray<string>; fix: "csv" | "picture" } | null;
  explanation: string;
}

export interface Problem {
  key: string;
  kind: "problem" | "duplicate";
  /** one or two words for the row's red tag */
  tag: string;
  /** what is wrong ("explanation missing") */
  what: string;
  /** what fixes it, one sentence ("Each explanation needs at least 40 characters."), or null */
  fix: string | null;
  /** after a number: "1 … needs an explanation" / "39 rows need an explanation" */
  one: string;
  many: string;
}

export interface ProblemGroup extends Problem {
  /** row indexes, in CSV order */
  rows: number[];
}

type Name = Omit<Problem, "kind"> & { kind?: Problem["kind"] };
const same = (key: string, tag: string, what: string, fix: string | null, one: string, many: string): Name => ({ key, tag, what, fix, one, many });

/** explanation messages: the server's one rule covers an empty and a short explanation; the cell says which */
const explanation = (min: string, state: "empty" | "short" | "both"): Name =>
  same(
    "explanation",
    "Explanation",
    state === "empty" ? "explanation missing" : state === "short" ? "explanation too short" : "explanation missing or too short",
    `Each explanation needs at least ${min} characters.`,
    state === "empty" ? "needs an explanation" : "needs a longer explanation",
    state === "empty" ? "need an explanation" : "need a longer explanation",
  );

const NAMES: Array<[RegExp, (m: RegExpExecArray, f: RowFacts) => Name]> = [
  [/^explanationMd (?:must be at least|is shorter than) (\d+) characters/, (m, f) => explanation(m[1], f.explanation.trim() ? "short" : "empty")],
  [/^explanationMd exceeds (\d+) characters/, (m) => same("explanation-long", "Explanation", "explanation too long", `An explanation can have at most ${m[1]} characters.`, "needs a shorter explanation", "need a shorter explanation")],
  [/^Topic '[\s\S]*' not found/, () => same("topic", "Topic", "topic not found", "Open the row and pick its topic.", "needs a topic from the list", "need a topic from the list")],
  [/^Topic '[\s\S]*' is ambiguous/, () => same("topic-two", "Topic", "two topics have this name", "Open the row and pick its topic.", "needs a topic from the list", "need a topic from the list")],
  [/^Topic is required/, () => same("topic-empty", "Topic", "topic missing", "Write the topic in the CSV.", "needs a topic", "need a topic")],
  [/^(?:question_text is empty|stem is required|stem is empty)/, () => same("question", "Question", "question missing", "Write the question in the CSV.", "has no question text", "have no question text")],
  [/^options is not valid JSON/, () => same("options-read", "Options", "options could not be read", 'Check the quotes of the options in the CSV ("" inside the cell).', "has options that could not be read", "have options that could not be read")],
  [/^(?:options missing A\/B\/C\/D keys|Exactly 4 options are required)/, () => same("options-four", "Options", "options missing", "Every question needs the options A, B, C and D.", "needs 4 options", "need 4 options")],
  [/^(?:Option \d+ text is empty|options\[\d+\]\.text is empty)/, () => same("option-empty", "Options", "an option is empty", "Every option needs a text or a picture.", "has an empty option", "have an empty option")],
  [/^Duplicate option text/, () => same("option-twice", "Options", "two options are the same", "The 4 options must be different.", "has two equal options", "have two equal options")],
  [/^(?:correct_answer |correctKey )/, () => same("answer", "Answer", "answer is wrong", "The answer must be A, B, C or D.", "needs an answer A to D", "need an answer A to D")],
  [/^exam_date and shift need /, () => same("pyq-missing", "Past paper", "past paper missing", "A row with exam_date or shift needs pyq_year and pyq_source.", "needs its past paper", "need their past paper")],
  [/^exam_date /, () => same("exam-date", "Exam date", "exam date is wrong", "Write the date like 22 Oct 2026. It must fit the paper's year and not be in the future.", "needs a correct exam date", "need a correct exam date")],
  [/^shift /, () => same("shift", "Shift", "shift is wrong", "The shift must be a number from 1 to 6.", "needs a shift from 1 to 6", "need a shift from 1 to 6")],
  [/^right_pct /, () => same("right-pct", "Right %", "right_pct is wrong", "right_pct must be a number from 0 to 100.", "needs a correct right_pct", "need a correct right_pct")],
  [/^time_sensitive /, () => same("time-sensitive", "Time-sensitive", "time_sensitive is wrong", "time_sensitive must be yes or no.", "needs yes or no in time_sensitive", "need yes or no in time_sensitive")],
  [/^difficulty /, () => same("difficulty", "Difficulty", "difficulty is wrong", "The difficulty must be easy, medium or hard.", "needs a difficulty", "need a difficulty")],
  [/ is not one of our uploaded images| was not found in our images/, () => same("picture", "Picture", "picture not uploaded here", "Add the picture in step 2.", "needs a picture uploaded here", "need a picture uploaded here")],
  [/: (?:raw HTML is not allowed|script\/iframe\/embedded markup is forbidden|inline event handlers are forbidden)/, () => same("html", "HTML", "HTML in the text", "HTML tags are not accepted.", "has HTML in the text", "have HTML in the text")],
  [/^(?:Exact duplicate of existing|Near-duplicate \(\d\.\d\d\) of existing)/, () => ({ ...same("in-bank", "Already in bank", "already in the bank", null, "is already in the bank", "are already in the bank"), kind: "duplicate" })],
  [/^(?:Exact duplicate of batch item|Near-duplicate \(\d\.\d\d\) of batch item|Same question as row \d+)/, () => ({ ...same("in-csv", "Repeated", "repeated in this CSV", null, "repeats an earlier row", "repeat an earlier row"), kind: "duplicate" })],
];

/** one message of the checks → its name */
export function nameProblem(message: string, facts: RowFacts): Problem {
  const text = message.replace(/^\[GATE_\d_[A-Z_]+\] /, "").replace(/^Row \d+: /, "").trim();
  for (const [re, to] of NAMES) {
    const m = re.exec(text);
    if (m) return { kind: "problem", ...to(m, facts) };
  }
  return { key: `other:${text}`, kind: "problem", tag: "Other", what: text, fix: text, one: "has another problem", many: "have another problem" };
}

/** every problem of one row, each once. A "To fix" row always has at least one; a duplicate row has its duplicate. */
export function rowProblems(f: RowFacts): Problem[] {
  if (f.status === null || f.status === "ready") return [];
  const out: Problem[] = [];
  const add = (p: Problem) => {
    if (!out.some((x) => x.key === p.key)) out.push(p);
  };
  if (f.marker) {
    const name = f.marker.fix === "picture" ? same("slot", "Picture", "picture missing", "Add the picture in step 2.", "needs a picture", "need a picture") : same("marker", "Image marker", "image marker is wrong", "Open the row to see what to write for its image marker.", "has a wrong image marker", "have a wrong image marker");
    add({ kind: "problem", ...name });
  }
  for (const r of f.reasons) add(nameProblem(r, f));
  if (f.status !== "problem") return out.filter((p) => p.kind === "duplicate");
  const real = out.filter((p) => p.kind === "problem");
  return real.length > 0 ? real : [nameProblem("The server did not accept this row.", f)];
}

/** the rows' problems → one group per distinct problem; the one with the most rows first */
export function groupProblems(rows: ReadonlyArray<RowFacts>): ProblemGroup[] {
  const groups = new Map<string, ProblemGroup>();
  const facts = new Map(rows.map((r) => [r.index, r]));
  for (const r of rows) {
    for (const p of rowProblems(r)) {
      const g = groups.get(p.key);
      if (g) g.rows.push(r.index);
      else groups.set(p.key, { ...p, rows: [r.index] });
    }
  }
  const ex = groups.get("explanation");
  if (ex) {
    const empty = ex.rows.filter((i) => !facts.get(i)?.explanation.trim()).length;
    const min = /\d+/.exec(ex.fix ?? "")?.[0] ?? "";
    Object.assign(ex, explanation(min, empty === ex.rows.length ? "empty" : empty === 0 ? "short" : "both"));
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || a.rows[0] - b.rows[0]);
}

/** problems named in the import bar before "+n more" */
export const MAX_LINES = 3;

export interface ImportNote {
  /** no row is ready */
  blocked: boolean;
  lead: string;
  parts: Array<{ group: ProblemGroup; text: string; link: "See it" | "See them" }>;
  more: number;
  /** what fixes the problems named here, each sentence once */
  fixes: string[];
}

/**
 * The import bar's sentence (owner, 16 Dec 2026). It only SAYS what the unchanged rule does: the ready rows import, the others
 * are skipped; with no ready row nothing imports.
 *   "38 will import · 1 will be skipped: needs an explanation"   "Import blocked: 39 rows need an explanation"
 */
export function importNote(counts: Pick<ImportCounts, "ready" | "skipped">, groups: ReadonlyArray<ProblemGroup>): ImportNote | null {
  const { ready, skipped } = counts;
  if (ready + skipped === 0) return null;
  if (skipped === 0) return { blocked: false, lead: `${ready} will import`, parts: [], more: 0, fixes: [] };
  const blocked = ready === 0;
  const alone = groups.length === 1 && groups[0].rows.length === skipped;
  return {
    blocked,
    lead: blocked ? "Import blocked:" : `${ready} will import · ${skipped} will be skipped:`,
    parts: groups.slice(0, MAX_LINES).map((g) => {
      const n = g.rows.length;
      const verb = n === 1 ? g.one : g.many;
      return { group: g, text: blocked ? `${n} ${n === 1 ? "row" : "rows"} ${verb}` : alone ? verb : `${n} ${verb}`, link: n === 1 ? "See it" : "See them" };
    }),
    more: Math.max(0, groups.length - MAX_LINES),
    fixes: [...new Set(groups.slice(0, MAX_LINES).flatMap((g) => (g.fix ? [g.fix] : [])))],
  };
}
