/**
 * IMPORTER-STEP3-LAYOUT + STEP3-ALIGN (mockup v4, decision 127) — how step 3 of the bulk importer SHOWS the rows' problems: the
 * same problem on many rows is named once, in the "Why" line and in the import bar; a row's Status cell names its first one.
 * Pure and client-safe. Gates: scripts/test_importer_step3_layout.cjs, scripts/test_step3_align.cjs.
 *
 * The truth stays where it was: lib/admin/bulk-check.ts (the server's dry-run), the page's CSV check and the image markers.
 * This module only NAMES their messages: it never adds or changes a problem, and it decides nothing about the import.
 * One thing is folded: "Skipped: earlier gate failed." only says that a later check did not run, so it is never counted
 * beside the problem that caused it. A message it does not know keeps its own words and is grouped only with the very same one.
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
  /** the row's red tag, the cause in a few words ("No explanation") */
  tag: string;
  /** the cause inside a sentence ("no explanation") */
  what: string;
  /** the "Why" line's note in brackets ("at least 40 characters needed"), or null */
  hint: string | null;
  /** what fixes it, one sentence ("Each explanation needs at least 40 characters."), or null */
  fix: string | null;
  /** after a number of rows: "1 row has no explanation" / "39 rows have no explanation" */
  one: string;
  many: string;
}

export interface ProblemGroup extends Problem {
  /** row indexes, in CSV order */
  rows: number[];
}

type Name = Omit<Problem, "kind" | "hint"> & Partial<Pick<Problem, "kind" | "hint">>;
const same = (key: string, tag: string, what: string, fix: string | null, one: string, many: string): Name => ({ key, tag, what, fix, one, many });

/** explanation messages: the server's one rule covers an empty and a short explanation; the cell says which */
const explanation = (min: string, state: "empty" | "short" | "both"): Name => {
  const what = state === "empty" ? "no explanation" : state === "short" ? "explanation too short" : "no explanation, or a short one";
  const has = state === "short" ? "a too short explanation" : what;
  return { ...same("explanation", "No explanation", what, `Each explanation needs at least ${min} characters.`, `has ${has}`, `have ${has}`), hint: `at least ${min} characters needed` };
};

const NAMES: Array<[RegExp, (m: RegExpExecArray, f: RowFacts) => Name]> = [
  [/^explanationMd (?:must be at least|is shorter than) (\d+) characters/, (m, f) => explanation(m[1], f.explanation.trim() ? "short" : "empty")],
  [/^explanationMd exceeds (\d+) characters/, (m) => same("explanation-long", "Explanation too long", "explanation too long", `An explanation can have at most ${m[1]} characters.`, "has a too long explanation", "have a too long explanation")],
  [/^Topic '[\s\S]*' not found/, () => same("topic", "Topic not found", "topic not found", "Open the row and pick its topic.", "has a topic that is not in the list", "have a topic that is not in the list")],
  [/^Topic '[\s\S]*' is ambiguous/, () => same("topic-two", "Topic not clear", "two topics have this name", "Open the row and pick its topic.", "has a topic name that fits two topics", "have a topic name that fits two topics")],
  [/^Topic is required/, () => same("topic-empty", "No topic", "no topic", "Open the row and pick its topic.", "has no topic", "have no topic")],
  [/^(?:question_text is empty|stem is required|stem is empty)/, () => same("question", "No question", "no question text", "Write the question in the CSV.", "has no question text", "have no question text")],
  [/^options is not valid JSON/, () => same("options-read", "Options not readable", "options that could not be read", 'Check the quotes of the options in the CSV ("" inside the cell).', "has options that could not be read", "have options that could not be read")],
  [/^(?:options missing A\/B\/C\/D keys|Exactly 4 options are required)/, () => same("options-four", "Options missing", "options missing", "Every question needs the options A, B, C and D.", "does not have 4 options", "do not have 4 options")],
  [/^(?:Option \d+ text is empty|options\[\d+\]\.text is empty)/, () => same("option-empty", "Empty option", "an empty option", "Every option needs a text or a picture.", "has an empty option", "have an empty option")],
  [/^Duplicate option text/, () => same("option-twice", "Equal options", "two equal options", "The 4 options must be different.", "has two equal options", "have two equal options")],
  [/^(?:correct_answer |correctKey )/, () => same("answer", "No valid answer", "no valid answer", "The answer must be A, B, C or D.", "has no answer A to D", "have no answer A to D")],
  [/^exam_date and shift need /, () => same("pyq-missing", "No past paper", "no past paper named", "A row with exam_date or shift needs pyq_year and pyq_source.", "has a date or shift without its past paper", "have a date or shift without their past paper")],
  [/^exam_date /, () => same("exam-date", "Wrong exam date", "a wrong exam date", "Write the date like 22 Oct 2026. It must fit the paper's year and not be in the future.", "has a wrong exam date", "have a wrong exam date")],
  [/^shift /, () => same("shift", "Wrong shift", "a wrong shift", "The shift must be a number from 1 to 6.", "has a wrong shift", "have a wrong shift")],
  [/^right_pct /, () => same("right-pct", "Wrong right_pct", "a wrong right_pct", "right_pct must be a number from 0 to 100.", "has a wrong right_pct", "have a wrong right_pct")],
  [/^time_sensitive /, () => same("time-sensitive", "Wrong time_sensitive", "a wrong time_sensitive", "time_sensitive must be yes or no.", "has a wrong time_sensitive", "have a wrong time_sensitive")],
  [/^difficulty /, () => same("difficulty", "No valid difficulty", "no valid difficulty", "The difficulty must be easy, medium or hard.", "has no valid difficulty", "have no valid difficulty")],
  [/ is not one of our uploaded images| was not found in our images/, () => same("picture", "Picture not ours", "a picture not uploaded here", "Add the picture in step 2.", "has a picture that was not uploaded here", "have a picture that was not uploaded here")],
  [/: (?:raw HTML is not allowed|script\/iframe\/embedded markup is forbidden|inline event handlers are forbidden)/, () => same("html", "HTML in the text", "HTML in the text", "HTML tags are not accepted.", "has HTML in the text", "have HTML in the text")],
  // IMPORTER-FIXPACK (F4, F8, F23, F25): the specific labels; "Other problem" stays the last fallback only
  [/^This row is incomplete: (\d+) of (\d+) columns/, (m) => ({ ...same("incomplete", "Incomplete row", "an incomplete row", "The AI's answer was cut off: ask it for the rest of the row, or delete the row.", "is incomplete", "are incomplete"), hint: `${m[1]} of ${m[2]} columns` })],
  [/^(?:pyq\.examSlug "[\s\S]*" does not match an existing exam|pyq\.examSlug is required|Exam '[\s\S]*' not found|Exam "[\s\S]*" was not found|Every question needs its exam)/, () => same("exam", "Wrong exam", "an exam that is not here", "Write the exam as it is in the exam list (its name or its slug), or copy the prompt again.", "names an exam that is not here", "name an exam that is not here")],
  [/^Duplicate option image in option \d+/, () => same("same-picture", "Same picture", "the same picture on two options", "Give each option its own picture in step 2.", "uses one picture for two options", "use one picture for two options")],
  [/^Conflicting answer:/, () => same("conflict", "Conflicting answer", "the same question with another right answer", "Check which answer is right and keep one of the two questions.", "is the same question as another with another right answer", "are the same question as another with another right answer")],
  [/^(?:Exact duplicate of (?:existing|an existing)|Near-duplicate \(\d\.\d\d\) of existing)/, () => ({ ...same("in-bank", "Already in bank", "already in the bank", null, "is already in the bank", "are already in the bank"), kind: "duplicate" })],
  [/^(?:Exact duplicate of batch item|Near-duplicate \(\d\.\d\d\) of batch item|Same question as row \d+)/, () => ({ ...same("in-csv", "Repeated in this CSV", "repeated in this CSV", null, "repeats an earlier row", "repeat an earlier row"), kind: "duplicate" })],
];

/** one message of the checks → its name */
export function nameProblem(message: string, facts: RowFacts): Problem {
  const text = readReason(message).text;
  for (const [re, to] of NAMES) {
    const m = re.exec(text);
    if (m) return { kind: "problem", hint: null, ...to(m, facts) };
  }
  return { key: `other:${text}`, kind: "problem", tag: "Other problem", what: text, hint: text, fix: text, one: "has another problem", many: "have another problem" };
}

/** the server's line for a check that did not run because an earlier one failed: a consequence, not a problem */
const FOLLOW_ON = /^(?:\[GATE_\d_[A-Z_]+\] )?Skipped: (?:Gate \d|earlier gate) failed\.?$/;

/** a row's messages without the follow-on lines; a follow-on line with no cause beside it stays (it is all we know) */
export function realReasons(reasons: ReadonlyArray<string>, hasOtherCause = false): string[] {
  const real = reasons.filter((r) => !FOLLOW_ON.test(r));
  return real.length > 0 || hasOtherCause ? real : [...reasons];
}

/**
 * IMPORTER-FIXPACK (F12, F13): one message as a person reads it — without its gate code and "Row n:", and the existing question it
 * names (its Bank id, from the end of a duplicate message) apart. The import result shows each skipped row's real reasons.
 */
export function readReason(message: string): { text: string; questionId: string | null } {
  const ref = / \[question:([0-9a-f-]{36})\]$/.exec(message);
  const text = message.replace(/ \[question:[0-9a-f-]{36}\]$/, "").replace(/^\[GATE_\d_[A-Z_]+\] /, "").replace(/^Row \d+: /, "").trim();
  return { text, questionId: ref ? ref[1] : null };
}

/** every problem of one row, each once. A "To fix" row always has at least one; a duplicate row has its duplicate. */
export function rowProblems(f: RowFacts): Problem[] {
  if (f.status === null || f.status === "ready") return [];
  const out: Problem[] = [];
  const add = (p: Problem) => {
    if (!out.some((x) => x.key === p.key)) out.push(p);
  };
  if (f.marker) {
    const name = f.marker.fix === "picture" ? same("slot", "No picture", "no picture yet", "Add the picture in step 2.", "has an empty picture slot", "have an empty picture slot") : same("marker", "Wrong image marker", "a wrong image marker", "Open the row to see what to write for its image marker.", "has a wrong image marker", "have a wrong image marker");
    add({ kind: "problem", hint: null, ...name });
  }
  for (const r of realReasons(f.reasons, !!f.marker)) add(nameProblem(r, f));
  if (f.status !== "problem") return out.filter((p) => p.kind === "duplicate");
  const real = out.filter((p) => p.kind === "problem");
  // IMPORTER-FIXPACK (F11): a row to fix that is also in the bank (or repeated) says so too, after its problems
  return [...(real.length > 0 ? real : [nameProblem("The server did not accept this row.", f)]), ...out.filter((p) => p.kind === "duplicate")];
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

/** problems named in one line before "+n more" */
export const MAX_LINES = 3;

export interface WhyNote {
  parts: Array<{ group: ProblemGroup; text: string }>;
  more: number;
}

/** IMPORTER-FIXPACK (F25): up to this many rows are named by number in the "Why" line ("Rows 2 and 5: …") */
export const NAMED_ROWS = 3;

/** "Row 2" / "Rows 2 and 5" / "Rows 2, 5 and 9" — the CSV's row numbers (the first question is row 1) */
export function rowNumbers(rows: ReadonlyArray<number>): string {
  const n = rows.map((i) => String(i + 1));
  return n.length === 1 ? `Row ${n[0]}` : `Rows ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/**
 * the "Why" line, one part per problem: "Row 2: the same picture on two options." / "Rows 2 and 5: an exam that is not here." /
 * "all 39 rows have no explanation (at least 40 characters needed)." — null when nothing needs a fix
 */
export function whyNote(total: number, groups: ReadonlyArray<ProblemGroup>): WhyNote | null {
  const causes = groups.filter((g) => g.kind === "problem");
  if (causes.length === 0) return null;
  return {
    parts: causes.slice(0, MAX_LINES).map((g) => {
      const n = g.rows.length;
      const hint = g.hint ? ` (${g.hint.replace(/\.$/, "")})` : "";
      if (n <= NAMED_ROWS && n < total) return { group: g, text: `${rowNumbers(g.rows)}: ${g.what}${hint}.` };
      const rows = n === 1 ? "1 row" : n === total ? `all ${n} rows` : `${n} rows`;
      return { group: g, text: `${rows} ${n === 1 ? g.one : g.many}${hint}.` };
    }),
    more: Math.max(0, causes.length - MAX_LINES),
  };
}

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
 * The import bar's sentence (STEP3-ALIGN, mockup v4). It only SAYS what the unchanged rule does: the ready rows import, the others
 * are skipped; with no ready row nothing imports (its causes are in the "Why" line above the rows).
 *   "38 will import · 1 will be skipped: no explanation"   "Nothing to import yet: 39 rows need a fix"
 */
export function importNote(counts: Pick<ImportCounts, "ready" | "skipped" | "problem">, groups: ReadonlyArray<ProblemGroup>): ImportNote | null {
  const { ready, skipped, problem } = counts;
  if (ready + skipped === 0) return null;
  const fixes = [...new Set(groups.slice(0, MAX_LINES).flatMap((g) => (g.fix ? [g.fix] : [])))];
  if (skipped === 0) return { blocked: false, lead: `${ready} will import`, parts: [], more: 0, fixes: [] };
  if (ready === 0) {
    const lead = problem > 0 ? `Nothing to import yet: ${problem} ${problem === 1 ? "row needs" : "rows need"} a fix` : `Nothing to import: ${skipped === 1 ? "the row is a duplicate" : `all ${skipped} rows are duplicates`}`;
    return { blocked: true, lead, parts: [], more: 0, fixes };
  }
  const alone = groups.length === 1 && groups[0].rows.length === skipped;
  return {
    blocked: false,
    lead: `${ready} will import · ${skipped} will be skipped:`,
    parts: groups.slice(0, MAX_LINES).map((g) => {
      const n = g.rows.length;
      return { group: g, text: alone ? g.what : `${g.what} (${n})`, link: n === 1 ? "See it" : "See them" };
    }),
    more: Math.max(0, groups.length - MAX_LINES),
    fixes,
  };
}
