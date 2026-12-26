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
  /** IMPORTER-MESSAGES: the row's question text (a too-long passage gets its own hint); optional */
  question?: string;
}

export interface Problem {
  key: string;
  kind: "problem" | "duplicate";
  /** the row's red tag, the cause in a few words ("No explanation", "Too long") */
  tag: string;
  /** the cause inside a sentence ("no explanation") */
  what: string;
  /** the "Why" line's note in brackets ("at least 40 characters needed"), or null — never the same words as `what` */
  hint: string | null;
  /** what fixes it, one sentence ("Each explanation needs at least 40 characters."), or null */
  fix: string | null;
  /** after a number of rows: "1 row has no explanation" / "39 rows have no explanation" */
  one: string;
  many: string;
  /** IMPORTER-MESSAGES: one more sentence after the "Why" line's part (a long passage: how to make it a passage set), or null */
  note?: string | null;
}

export interface ProblemGroup extends Problem {
  /** row indexes, in CSV order */
  rows: number[];
  /** IMPORTER-MESSAGES: the rows whose FIRST problem this is (their Status tag names it): the import bar counts a row once */
  first: number[];
}

type Name = Omit<Problem, "kind" | "hint"> & Partial<Pick<Problem, "kind" | "hint" | "note">>;
const same = (key: string, tag: string, what: string, fix: string | null, one: string, many: string): Name => ({ key, tag, what, fix, one, many });

/** IMPORTER-MESSAGES: a limit as a person writes it ("2000" → "2,000") */
const num = (n: string) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** explanation messages: the server's one rule covers an empty and a short explanation; the cell says which */
const explanation = (min: string, state: "empty" | "short" | "both"): Name => {
  const what = state === "empty" ? "no explanation" : state === "short" ? "explanation too short" : "no explanation, or a short one";
  const has = state === "short" ? "a too short explanation" : what;
  return { ...same("explanation", state === "short" ? "Explanation too short" : "No explanation", what, `Each explanation needs at least ${min} characters.`, `has ${has}`, `have ${has}`), hint: `at least ${min} characters needed` };
};

/**
 * IMPORTER-PASSAGE-COPY (owner, 27 Dec 2026): passage sets are live (PASSAGE-GROUPS P1), so a question that carries a long passage
 * is told how to make it a set (was IMPORTER-MESSAGES' "keep this row aside for now").
 */
export const PASSAGE_NOTE =
  "This question carries a long passage. Put the passage in passage_text (first row of the set) and give each question of the passage the same passage_key.";
export const PASSAGE_NOTE_MANY =
  "These questions carry long passages. Put each passage in passage_text (first row of its set) and give each question of a passage the same passage_key.";
/** a question that carries a passage: it says so, or it has two or more numbered blanks */
export function hasPassage(text: string | undefined): boolean {
  const t = text ?? "";
  return /\b(?:passage|cloze|comprehension|paragraph)\b/i.test(t) || (t.match(/_{3,}|\(\s*\d{1,2}\s*\)|\[\s*\d{1,2}\s*\]/g)?.length ?? 0) >= 2;
}
/** "stem exceeds 2000 characters." → "Too long"; a passage gets the passage-groups note instead of "shorten it" */
const questionLong = (max: string, f: RowFacts): Name => {
  const what = `question text is longer than ${num(max)} characters`;
  if (hasPassage(f.question)) {
    return { ...same("question-long-passage", "Too long", `question text (with its passage) is longer than ${num(max)} characters`, PASSAGE_NOTE, `has a passage longer than ${num(max)} characters`, `have a passage longer than ${num(max)} characters`), note: PASSAGE_NOTE };
  }
  return same("question-long", "Too long", what, `Shorten the question text to ${num(max)} characters or fewer.`, `has question text longer than ${num(max)} characters`, `have question text longer than ${num(max)} characters`);
};

/** a check that could not finish (a lookup failed): nothing about the row is known yet */
const notChecked = () => same("not-checked", "Not checked", "a check that could not finish", "Nothing was saved: check the CSV again in a minute.", "could not be checked", "could not be checked");

// IMPORTER-MESSAGES: every tag is a few plain words — no field names of the server (stem, explanationMd, pyq…, correctKey)
const NAMES: Array<[RegExp, (m: RegExpExecArray, f: RowFacts) => Name]> = [
  [/^explanationMd (?:must be at least|is shorter than) (\d+) characters/, (m, f) => explanation(m[1], f.explanation.trim() ? "short" : "empty")],
  [/^explanationMd exceeds (\d+) characters/, (m) => same("explanation-long", "Explanation too long", `explanation longer than ${num(m[1])} characters`, `An explanation can have at most ${num(m[1])} characters.`, `has an explanation longer than ${num(m[1])} characters`, `have an explanation longer than ${num(m[1])} characters`)],
  [/^stem exceeds (\d+) characters/, (m, f) => questionLong(m[1], f)],
  [/^Option (\d+) text exceeds (\d+) characters/, (m) => same("option-long", "Option too long", `an option longer than ${num(m[2])} characters`, `An option can have at most ${num(m[2])} characters.`, `has an option longer than ${num(m[2])} characters`, `have an option longer than ${num(m[2])} characters`)],
  [/^Topic ['"][\s\S]*['"] (?:not found|was not found)/, () => same("topic", "Topic not found", "topic not found", "Open the row and pick its topic.", "has a topic that is not in the list", "have a topic that is not in the list")],
  [/^Topic '[\s\S]*' is ambiguous/, () => same("topic-two", "Topic not clear", "two topics have this name", "Open the row and pick its topic.", "has a topic name that fits two topics", "have a topic name that fits two topics")],
  [/^Topic is required/, () => same("topic-empty", "No topic", "no topic", "Open the row and pick its topic.", "has no topic", "have no topic")],
  [/^Subtopic ['"][\s\S]*['"] (?:not found|was not found)/, () => same("subtopic", "Subtopic not found", "a subtopic that is not in the list", "Leave the subtopic empty, or pick one after the import.", "has a subtopic that is not in the list", "have a subtopic that is not in the list")],
  [/^Subject '[\s\S]*' not found/, () => same("subject", "Subject not found", "a subject that is not here", "Pick the section again in step 1, or copy the prompt again.", "names a subject that is not here", "name a subject that is not here")],
  [/^pattern_section_id '[\s\S]*' not found/, () => same("section", "Section not found", "a section that is not here", "Pick the section again in step 1, or copy the prompt again.", "names a section that is not here", "name a section that is not here")],
  [/^(?:question_text is empty|stem is required|stem is empty)/, () => same("question", "No question", "no question text", "Write the question in the CSV.", "has no question text", "have no question text")],
  [/^options is not valid JSON/, () => same("options-read", "Options not readable", "options that could not be read", 'Check the quotes of the options in the CSV ("" inside the cell).', "has options that could not be read", "have options that could not be read")],
  [/^(?:options missing A\/B\/C\/D keys|Exactly 4 options are required|Option \d+ key must be one of)/, () => same("options-four", "Options missing", "options missing", "Every question needs the options A, B, C and D.", "does not have 4 options", "do not have 4 options")],
  [/^(?:Option \d+ text is empty|options\[\d+\]\.text is empty)/, () => same("option-empty", "Empty option", "an empty option", "Every option needs a text or a picture.", "has an empty option", "have an empty option")],
  [/^Duplicate option text/, () => same("option-twice", "Equal options", "two equal options", "The 4 options must be different.", "has two equal options", "have two equal options")],
  [/^(?:correct_answer |correctKey )/, () => same("answer", "No valid answer", "no valid answer", "The answer must be A, B, C or D.", "has no answer A to D", "have no answer A to D")],
  [/^exam_date and shift need /, () => same("pyq-missing", "No past paper", "no past paper named", "A row with an exam date or a shift also needs the paper's year and exam (the pyq_year and pyq_source columns).", "has a date or shift without its past paper", "have a date or shift without their past paper")],
  [/^(?:exam_date |pyq\.examDate )/, () => same("exam-date", "Wrong exam date", "a wrong exam date", "Write the date like 22 Oct 2026. It must fit the paper's year and not be in the future.", "has a wrong exam date", "have a wrong exam date")],
  [/^shift /, () => same("shift", "Wrong shift", "a wrong shift", "The shift must be a number from 1 to 6.", "has a wrong shift", "have a wrong shift")],
  [/^right_pct /, () => same("right-pct", "Wrong % right", "a wrong % right", "The % of students who got it right must be a number from 0 to 100 (the right_pct column).", "has a wrong % right", "have a wrong % right")],
  [/^(?:time_sensitive |timeSensitive )/, () => same("time-sensitive", "Wrong time-sensitive", "a wrong time-sensitive value", "Time-sensitive must be yes or no (the time_sensitive column).", "has a wrong time-sensitive value", "have a wrong time-sensitive value")],
  [/^difficulty /, () => same("difficulty", "No valid difficulty", "no valid difficulty", "The difficulty must be easy, medium or hard.", "has no valid difficulty", "have no valid difficulty")],
  [/^language must be one of/, () => same("language", "Wrong language", "a wrong language", "The language must be en (English) or hi (Hindi).", "has a wrong language", "have a wrong language")],
  [/^pyq\.year /, () => same("pyq-year", "Wrong paper year", "a wrong past-paper year", "Write the paper's year as 4 digits, not in the future.", "has a wrong past-paper year", "have a wrong past-paper year")],
  [/^pyq\.reference exceeds (\d+) characters/, (m) => same("pyq-name-long", "Paper name too long", `a past-paper name longer than ${num(m[1])} characters`, `A past-paper name can have at most ${num(m[1])} characters.`, "has a too long past-paper name", "have a too long past-paper name")],
  [/^(?:pyq\.reference is required|PYQ items require a pyq block|ORIGINAL items must not carry a pyq block)/, () => same("pyq-details", "Past paper unclear", "past-paper details that do not fit", "A past-paper question needs both its year and its exam; an original question needs neither.", "has past-paper details that do not fit", "have past-paper details that do not fit")],
  [/ is not one of our uploaded images| was not found in our images/, () => same("picture", "Picture not ours", "a picture not uploaded here", "Add the picture in step 2.", "has a picture that was not uploaded here", "have a picture that was not uploaded here")],
  [/: an image inside the text is not accepted/, () => same("picture-in-text", "Picture in the text", "a picture inside the text", "Put the picture in its own column (question_image) or in the option, not in the text.", "has a picture inside the text", "have a picture inside the text")],
  [/: (?:raw HTML is not allowed|script\/iframe\/embedded markup is forbidden|inline event handlers are forbidden)/, () => same("html", "HTML in the text", "HTML in the text", "HTML tags are not accepted.", "has HTML in the text", "have HTML in the text")],
  [/: dangerous URL scheme/, () => same("unsafe-link", "Unsafe link", "an unsafe link in the text", "Remove links that start with javascript:, data:, file: or blob:.", "has an unsafe link in the text", "have an unsafe link in the text")],
  [/: residual citation artifacts/, () => same("citation", "AI source marks", "the AI's source marks in the text", "Remove the AI's source marks (like [1] or 【3】) from the text.", "still has the AI's source marks", "still have the AI's source marks")],
  [/^(?:Taxonomy lookup failed|PYQ exam lookup failed|Image lookup failed|Checksum missing|Taxonomy could not be resolved)/, () => notChecked()],
  [/^Payload exceeds \d+ bytes/, () => same("too-much", "Batch too big", "a batch too big to check at once", "Split the CSV into smaller parts.", "is in a batch too big to check", "are in a batch too big to check")],
  // PASSAGE-GROUPS P1 (lib/questions/passage-set.ts): a set imports whole or not at all — the rules of a set, in plain words
  [/^Set [A-Za-z0-9_-]{1,32} is skipped because of rows? /, () => same("set-waits", "Waits for set", "waiting for its set", "A set imports whole or not at all: fix the set's other row and check again.", "waits for its set", "wait for their set")],
  [/^Rows of set [\s\S]* must sit together/, () => same("set-apart", "Set rows apart", "rows of a set that do not sit together", "Rows of a set must sit together.", "is apart from the rest of its set", "are apart from the rest of their set")],
  [/^The passage text of set [\s\S]* goes on its first row/, () => same("set-no-passage", "No passage text", "no passage text on the set's first row", "The passage text goes on the first row of the set only.", "starts a set without its passage text", "start a set without their passage text")],
  [/^(?:The passage text goes on the first row of set|passage_title and passage_kind go on the first row of set)/, () => same("set-passage-row", "Passage on wrong row", "passage text on a later row of its set", "The passage text goes on the first row of the set only.", "has passage text on a later row", "have passage text on a later row")],
  [/^The passage of set [\s\S]* has ([\d,]+) characters; it needs ([\d,]+) to ([\d,]+)/, (m) => ({ ...same("set-passage-length", "Passage length", "a passage of the wrong length", `A passage has ${m[2]} to ${m[3]} characters.`, "has a passage of the wrong length", "have a passage of the wrong length"), hint: `${m[1]} characters` })],
  [/^Set [A-Za-z0-9_-]{1,32} has (\d+) questions?; a set has (\d+) to (\d+)/, (m) => ({ ...same("set-size", "Set size", "a set of the wrong size", `A set has ${m[2]} to ${m[3]} questions.`, "is in a set of the wrong size", "are in a set of the wrong size"), hint: `${m[1]} in the set` })],
  [/^passage_key "[\s\S]*" must be/, () => same("set-key", "Wrong passage key", "a passage key that cannot be used", "A passage key has up to 32 letters, digits, - or _.", "has a passage key that cannot be used", "have a passage key that cannot be used")],
  [/^passage_kind must be/, () => same("set-kind", "Wrong passage kind", "a wrong passage kind", "The passage kind is reading or cloze (or leave it empty).", "has a wrong passage kind", "have a wrong passage kind")],
  [/^This row has passage text but no passage_key/, () => same("set-no-key", "No passage key", "passage text without a passage key", "Give the set's rows the same passage_key.", "has passage text without a passage key", "have passage text without a passage key")],
  [/^Pictures are not used in passage sets yet/, () => same("set-picture", "Picture in a set", "a picture in a passage set", "Passage sets have no pictures yet: remove the picture or import the row on its own.", "has a picture in a passage set", "have a picture in a passage set")],
  [/^The past paper goes on the first row of set/, () => same("set-past-paper", "Past paper on wrong row", "another past paper than its set's first row", "The past paper goes on the first row of the set; the set shares it.", "names another past paper than its set", "name another past paper than their set")],
  [/^Every row of set [\s\S]* needs the same/, () => same("set-mixed", "Set mixes rows", "a set with rows of another topic, exam or section", "Every row of a set has the same topic, exam, section and language.", "does not match the rest of its set", "do not match the rest of their set")],
  [/^This passage is already in the bank: set /, () => same("set-in-bank", "Passage in bank", "a passage that is already in the bank", "This passage is in the bank already: import only new passages.", "has a passage that is already in the bank", "have a passage that is already in the bank")],
  [/^Set [A-Za-z0-9_-]{1,32} (?:is skipped: a set imports whole|was not saved)/, () => same("set-not-saved", "Set skipped", "a set that was not saved", "A set imports whole or not at all: fix its rows and import it again.", "is in a set that was not saved", "are in a set that was not saved")],
  // IMPORTER-FIXPACK (F4, F8, F23, F25): the specific labels; "Not accepted" (was "Other problem") stays the last fallback only
  [/^This row is incomplete: (\d+) of (\d+) columns/, (m) => ({ ...same("incomplete", "Incomplete row", "an incomplete row", "The AI's answer was cut off: ask it for the rest of the row, or delete the row.", "is incomplete", "are incomplete"), hint: `${m[1]} of ${m[2]} columns` })],
  [/^(?:pyq\.examSlug "[\s\S]*" does not match an existing exam|pyq\.examSlug is required|Exam '[\s\S]*' not found|Exam "[\s\S]*" was not found|Every question needs its exam)/, () => same("exam", "Wrong exam", "an exam that is not here", "Write the exam as it is in the exam list (its name or its slug), or copy the prompt again.", "names an exam that is not here", "name an exam that is not here")],
  [/^Duplicate option image in option \d+/, () => same("same-picture", "Same picture", "the same picture on two options", "Give each option its own picture in step 2.", "uses one picture for two options", "use one picture for two options")],
  [/^Conflicting answer:/, () => same("conflict", "Conflicting answer", "the same question with another right answer", "Check which answer is right and keep one of the two questions.", "is the same question as another with another right answer", "are the same question as another with another right answer")],
  [/^(?:Exact duplicate of (?:existing|an existing)|Near-duplicate \(\d\.\d\d\) of existing)/, () => ({ ...same("in-bank", "Already in bank", "already in the bank", null, "is already in the bank", "are already in the bank"), kind: "duplicate" })],
  [/^(?:Exact duplicate of batch item|Near-duplicate \(\d\.\d\d\) of batch item|Same question as row \d+)/, () => ({ ...same("in-csv", "Repeated in this CSV", "repeated in this CSV", null, "repeats an earlier row", "repeat an earlier row"), kind: "duplicate" })],
];

/**
 * IMPORTER-MESSAGES: a message of the checks without the server's field names, for the few that have no name above
 * ("stem exceeds 2000 characters." → "question text exceeds 2,000 characters"). Display only.
 */
export function plainWords(text: string): string {
  const letter = (i: string) => "ABCD"[Number(i)] ?? String(Number(i) + 1);
  return text
    .replace(/\s*\(fail-closed\)/g, "")
    .replace(/\b([Ss])tem\b/g, (_, c: string) => (c === "S" ? "Question text" : "question text"))
    .replace(/\bexplanationMd\b/g, "explanation")
    .replace(/\boptions\[(\d+)\]\.text\b/g, (_, i: string) => `option ${letter(i)}`)
    .replace(/\boptions\[(\d+)\]/g, (_, i: string) => `option ${letter(i)}`)
    .replace(/\bOption (\d) /g, (_, n: string) => `Option ${letter(String(Number(n) - 1))} `)
    .replace(/\bcorrectKey\b/g, "answer")
    .replace(/\btimeSensitive\b/g, "time-sensitive")
    .replace(/\bpyq\.examSlug\b/g, "past paper's exam")
    .replace(/\bpyq\.examDate\b/g, "exam date")
    .replace(/\bpyq\.year\b/g, "past paper's year")
    .replace(/\bpyq\.reference\b/g, "past paper's name")
    .replace(/\bpyq\.tier\b/g, "past paper's tier")
    .replace(/\ba pyq block\b/g, "past-paper details")
    .replace(/\bPYQ items\b/g, "Past-paper questions")
    .replace(/\bORIGINAL items\b/g, "Original questions")
    .replace(/\bdistractorRationale\.([A-D])\b/g, "the note on option $1")
    .replace(/\bcognitiveTrap\b/g, "the trap note")
    .replace(/\bclientRef\b/g, "row label")
    .replace(/\b(\d{4,})(?= (?:characters|chars|bytes))/g, (n: string) => num(n));
}

/**
 * IMPORTER-MESSAGES: a look-alike warning in plain words — it imports, so it never says "duplicate" or a similarity score:
 * "Likely duplicate (0.93): all 4 options are the same as existing question "…" on this topic — it imports; check it in Review."
 * → "Looks like existing question "…" on this topic: all 4 options are the same. It imports — check it in Review."
 */
export function lookalikeWords(text: string): string {
  const m = /^(?:Likely|Possible) duplicate \(\d\.\d\d\): (all 4|\d of 4) options are the same as ([\s\S]+?) — it imports; check it in Review\.?$/.exec(text);
  if (m) return `Looks like ${m[2]}: ${m[1]} options are the same. It imports — check it in Review.`;
  const f = /^Same wording as ([\s\S]+?) but different figures \(\d\.\d\d\) — reviewer must check\.?$/.exec(text);
  if (f) return `Same wording as ${f[1]}, with other figures. It imports — check it in Review.`;
  return plainWords(text.replace(/^PYQ from /, "Past paper from "));
}

/** one message of the checks → its name */
export function nameProblem(message: string, facts: RowFacts): Problem {
  const text = readReason(message).text;
  for (const [re, to] of NAMES) {
    const m = re.exec(text);
    if (m) return { kind: "problem", hint: null, note: null, ...to(m, facts) };
  }
  // IMPORTER-MESSAGES: a message we do not know is said once, in plain words (it was "Other problem" and its words twice)
  const what = plainWords(text).replace(/\.$/, "");
  return { key: `other:${text}`, kind: "problem", tag: "Not accepted", what, hint: null, fix: null, one: "was not accepted", many: "were not accepted", note: null };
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
    add({ kind: "problem", hint: null, note: null, ...name });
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
    rowProblems(r).forEach((p, k) => {
      const g = groups.get(p.key) ?? { ...p, rows: [], first: [] };
      g.rows.push(r.index);
      if (k === 0) g.first.push(r.index);
      groups.set(p.key, g);
    });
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

/** a note said after a part of the "Why" line, for one row or for many (the passage note has its own plural) */
const noteFor = (note: string | null | undefined, n: number) => (note ? ` ${n === 1 || note !== PASSAGE_NOTE ? note : PASSAGE_NOTE_MANY}` : "");

/**
 * the "Why" line, one part per problem: "Row 2: the same picture on two options." / "Rows 2 and 5: an exam that is not here." /
 * "all 39 rows have no explanation (at least 40 characters needed)." — null when nothing needs a fix. IMPORTER-MESSAGES: each
 * cause is said once ("Rows 18 and 20: question text is longer than 2,000 characters."): a hint never repeats the cause.
 */
export function whyNote(total: number, groups: ReadonlyArray<ProblemGroup>): WhyNote | null {
  const causes = groups.filter((g) => g.kind === "problem");
  if (causes.length === 0) return null;
  return {
    parts: causes.slice(0, MAX_LINES).map((g) => {
      const n = g.rows.length;
      const h = g.hint?.replace(/\.$/, "") ?? "";
      const hint = h && !g.what.includes(h) ? ` (${h})` : "";
      if (n <= NAMED_ROWS && n < total) return { group: g, text: `${rowNumbers(g.rows)}: ${g.what}${hint}.${noteFor(g.note, n)}` };
      const rows = n === 1 ? "1 row" : n === total ? `all ${n} rows` : `${n} rows`;
      return { group: g, text: `${rows} ${n === 1 ? g.one : g.many}${hint}.${noteFor(g.note, n)}` };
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

/** a tag inside a sentence: "Too long" → "too long" ("HTML in the text" keeps its capitals) */
const inSentence = (tag: string) => (/^[A-Z][a-z]/.test(tag) ? tag.charAt(0).toLowerCase() + tag.slice(1) : tag);

/**
 * The skipped rows, each ONCE, under its first problem — the words of its Status tag (IMPORTER-MESSAGES): the counts add up to the
 * skipped rows, and the duplicates counted here are the rows the Duplicates filter shows. A row to fix that is also a duplicate
 * counts under its problem. Same-worded tags share one part ("Too long": a long question, a long passage).
 */
export function skippedGroups(groups: ReadonlyArray<ProblemGroup>): ProblemGroup[] {
  const byTag = new Map<string, ProblemGroup>();
  for (const g of groups) {
    if (g.first.length === 0) continue;
    const b = byTag.get(g.tag);
    if (b) b.rows = [...b.rows, ...g.first].sort((x, y) => x - y);
    else byTag.set(g.tag, { ...g, key: `skipped:${g.tag}`, what: inSentence(g.tag), rows: [...g.first], first: [...g.first] });
  }
  for (const b of byTag.values()) b.first = [...b.rows];
  return [...byTag.values()].sort((a, b) => b.rows.length - a.rows.length || a.rows[0] - b.rows[0]);
}

/**
 * The import bar's sentence (STEP3-ALIGN, mockup v4). It only SAYS what the unchanged rule does: the ready rows import, the others
 * are skipped; with no ready row nothing imports (its causes are in the "Why" line above the rows).
 * IMPORTER-MESSAGES: the outcome once, each skipped row counted once (skippedGroups):
 *   "43 will import · 2 skipped (too long) See them"   "40 will import · 5 skipped: too long (2) See them · no explanation (3) See them"
 *   "Nothing to import yet: 39 rows need a fix"
 */
export function importNote(counts: Pick<ImportCounts, "ready" | "skipped" | "problem">, groups: ReadonlyArray<ProblemGroup>): ImportNote | null {
  const { ready, skipped, problem } = counts;
  if (ready + skipped === 0) return null;
  const fixes = [...new Set(groups.filter((g) => g.kind === "problem").slice(0, MAX_LINES).flatMap((g) => (g.fix ? [g.fix] : [])))];
  if (skipped === 0) return { blocked: false, lead: `${ready} will import`, parts: [], more: 0, fixes: [] };
  if (ready === 0) {
    const lead = problem > 0 ? `Nothing to import yet: ${problem} ${problem === 1 ? "row needs" : "rows need"} a fix` : `Nothing to import: ${skipped === 1 ? "the row is a duplicate" : `all ${skipped} rows are duplicates`}`;
    return { blocked: true, lead, parts: [], more: 0, fixes };
  }
  const parts = skippedGroups(groups);
  const alone = parts.length === 1;
  return {
    blocked: false,
    lead: `${ready} will import · ${skipped} skipped${alone ? "" : ":"}`,
    parts: parts.slice(0, MAX_LINES).map((g) => {
      const n = g.rows.length;
      return { group: g, text: alone ? `(${g.what})` : `${g.what} (${n})`, link: n === 1 ? "See it" : "See them" };
    }),
    more: Math.max(0, parts.length - MAX_LINES),
    fixes,
  };
}
