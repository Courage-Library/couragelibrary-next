/**
 * PASSAGE-GROUPS P1 (owner "go", 26 Dec 2026; decisions docs/ops/PASSAGE_GROUPS_STEP0.md §9) — the rules of a passage set in a
 * bulk-import CSV. Pure and client-safe: the bulk importer's page (structural check, slices, step 3) and the server
 * (QuestionCsvImporterService) read the SAME rules; migration 190 (fn_import_passage_set) enforces them again in SQL.
 *
 *   A set = 2–10 rows with the same passage_key (letters, digits, - or _; up to 32), side by side in the CSV.
 *   The passage text (100–6,000 characters) goes on the FIRST row of the set only; a later row leaves passage_text empty.
 *   The past paper (pyq_year, pyq_source, exam_date, shift) goes on the first row too: the whole set inherits it.
 *   Every row of a set has the same topic, exam, section and language. No pictures in a set (P1).
 *   One bad row → the whole set is skipped; the other rows and sets import.
 *   An import slice never splits a set (sliceBounds).
 * A normal question (no passage_key) is checked exactly as before: its 2,000-character limit is unchanged.
 * Gate: scripts/test_passage_groups_p1.cjs (PASSAGE-GROUPS-P1).
 */

export const PASSAGE_MIN_CHARS = 100;
export const PASSAGE_MAX_CHARS = 6000;
export const SET_MIN_QUESTIONS = 2;
export const SET_MAX_QUESTIONS = 10;
export const PASSAGE_KEY_MAX = 32;
export const PASSAGE_KEY_RE = /^[A-Za-z0-9_-]{1,32}$/;
/** the columns of a set (optional: a CSV without them imports as before) */
export const PASSAGE_COLS = ["passage_key", "passage_text", "passage_title", "passage_kind"] as const;
/** the past-paper columns that belong to the passage */
const PAST_PAPER_COLS = ["pyq_year", "pyq_source", "exam_date", "shift"] as const;
/** what a set's rows must share */
const SAME_COLS = ["topic", "category_id", "pattern_section_id", "language"] as const;

/** what the duplicate check hashes for a question of a set: its wording WITH its passage (SQL fn_qf_passage_question_checksum) */
export const PASSAGE_MARK = "\nqfpassage\n";
export function passageDuplicateText(stem: string, passageText: string): string {
  return `${stem}${PASSAGE_MARK}${passageText.trim()}`;
}

export type PassageKind = "reading" | "cloze";

export interface PassageSet {
  key: string;
  /** index of the first row of the set (0 = the CSV's first question) */
  start: number;
  /** index after the set's last row */
  end: number;
  text: string;
  title: string | null;
  kind: PassageKind;
}

export interface PassageSets {
  sets: PassageSet[];
  /** each row's set (its index in `sets`), or null for a normal question */
  setOf: Array<number | null>;
  /** the rows' own problems with the set rules (row index → reasons); a set with any of them is skipped whole */
  problems: Map<number, string[]>;
}

type Row = Record<string, unknown>;
const cell = (r: Row, k: string) => (r[k] === undefined || r[k] === null ? "" : String(r[k]).trim());
const num = (n: number) => n.toLocaleString("en-IN");

/** a cloze passage has numbered blanks: "(1)", "[2]", "__3__" — two or more */
export function guessKind(text: string): PassageKind {
  return (text.match(/\(\s*\d{1,2}\s*\)|\[\s*\d{1,2}\s*\]|_{2,}\s*\d{1,2}\s*_{0,}/g)?.length ?? 0) >= 2 ? "cloze" : "reading";
}

/** the sets of these rows and what is wrong with them (rows in CSV order) */
export function findPassageSets(rows: ReadonlyArray<Row>): PassageSets {
  const setOf: Array<number | null> = rows.map(() => null);
  const problems = new Map<number, string[]>();
  const add = (i: number, reason: string) => problems.set(i, [...(problems.get(i) ?? []), reason]);
  const sets: PassageSet[] = [];
  const seen = new Map<string, number>();

  let i = 0;
  while (i < rows.length) {
    const key = cell(rows[i], "passage_key");
    if (!key) {
      if (cell(rows[i], "passage_text")) add(i, "This row has passage text but no passage_key.");
      i++;
      continue;
    }
    let end = i + 1;
    while (end < rows.length && cell(rows[end], "passage_key") === key) end++;
    const index = sets.length;
    const first = rows[i];
    const text = cell(first, "passage_text");
    const kindCell = cell(first, "passage_kind").toLowerCase();
    const kind: PassageKind = kindCell === "cloze" || kindCell === "reading" ? kindCell : guessKind(text);
    sets.push({ key, start: i, end, text, title: cell(first, "passage_title") || null, kind });
    for (let r = i; r < end; r++) setOf[r] = index;

    if (seen.has(key)) {
      // a key that comes back after other rows: every row of it is refused (rows of a set sit together)
      const earlier = sets[seen.get(key)!];
      for (let r = earlier.start; r < earlier.end; r++) add(r, `Rows of set ${key} must sit together.`);
      for (let r = i; r < end; r++) add(r, `Rows of set ${key} must sit together.`);
    }
    seen.set(key, index);

    if (!PASSAGE_KEY_RE.test(key)) add(i, `passage_key "${key.slice(0, 40)}" must be up to ${PASSAGE_KEY_MAX} letters, digits, - or _.`);
    if (kindCell && kindCell !== "cloze" && kindCell !== "reading") add(i, `passage_kind must be reading or cloze.`);
    if (!text) add(i, `The passage text of set ${key} goes on its first row.`);
    else if (text.length < PASSAGE_MIN_CHARS || text.length > PASSAGE_MAX_CHARS) {
      add(i, `The passage of set ${key} has ${num(text.length)} characters; it needs ${num(PASSAGE_MIN_CHARS)} to ${num(PASSAGE_MAX_CHARS)}.`);
    }
    const size = end - i;
    if (size < SET_MIN_QUESTIONS || size > SET_MAX_QUESTIONS) {
      add(i, `Set ${key} has ${size} question${size === 1 ? "" : "s"}; a set has ${SET_MIN_QUESTIONS} to ${SET_MAX_QUESTIONS}.`);
    }
    for (let r = i + 1; r < end; r++) {
      if (cell(rows[r], "passage_text")) add(r, `The passage text goes on the first row of set ${key} only.`);
      if (cell(rows[r], "passage_title") || cell(rows[r], "passage_kind")) add(r, `passage_title and passage_kind go on the first row of set ${key} only.`);
      for (const c of PAST_PAPER_COLS) {
        if (cell(rows[r], c) && cell(rows[r], c) !== cell(first, c)) add(r, `The past paper goes on the first row of set ${key}; the set shares it.`);
      }
      for (const c of SAME_COLS) {
        if (cell(rows[r], c).toLowerCase() !== cell(first, c).toLowerCase()) add(r, `Every row of set ${key} needs the same ${c === "category_id" ? "exam" : c === "pattern_section_id" ? "section" : c}.`);
      }
    }
    for (let r = i; r < end; r++) {
      const type = cell(rows[r], "options_type").toLowerCase();
      if (cell(rows[r], "question_image") || cell(rows[r], "question_image_url") || type === "image" || type === "mixed") {
        add(r, "Pictures are not used in passage sets yet.");
      }
    }
    i = end;
  }
  // each reason once per row
  for (const [r, list] of problems) problems.set(r, [...new Set(list)]);
  return { sets, setOf, problems };
}

/** the rows of the set this row belongs to, or null */
export function setRows(found: PassageSets, row: number): { set: PassageSet; rows: number[] } | null {
  const s = found.setOf[row];
  if (s === null || s === undefined) return null;
  const set = found.sets[s];
  return { set, rows: Array.from({ length: set.end - set.start }, (_, k) => set.start + k) };
}

/**
 * The import's slices: at most `size` rows each, and a set is never cut — a slice ends before a set that would not fit.
 * [start, end) pairs, 0-based, covering every row once, in order. A set is never longer than a slice (10 ≤ 20).
 */
export function sliceBounds(total: number, size: number, setOf: ReadonlyArray<number | null>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = 0;
  while (start < total) {
    let end = Math.min(start + size, total);
    if (end < total) {
      const s = setOf[end];
      // the row after the slice belongs to the same set as the slice's last row: end the slice where that set starts
      if (s !== null && s !== undefined && setOf[end - 1] === s) {
        let first = end - 1;
        while (first > start && setOf[first - 1] === s) first--;
        if (first > start) end = first;
        // the set starts this slice and is longer than it: the slice takes the whole set (at most 10 rows)
        else while (end < total && setOf[end] === s) end++;
      }
    }
    out.push([start, end]);
    start = end;
  }
  return out;
}

/** "Set RC-12 is skipped because of row 4." — the reason a good row of a bad set carries (the page shows it as "Waits for set") */
export const WAITS_FOR_SET = /^Set ([A-Za-z0-9_-]{1,32}) is skipped because of (row|rows) ([\d, and]+)\.$/;
export function waitsForSetReason(key: string, badRows: ReadonlyArray<number>): string {
  const list = badRows.length === 1 ? String(badRows[0]) : `${badRows.slice(0, -1).join(", ")} and ${badRows[badRows.length - 1]}`;
  return `Set ${key} is skipped because of ${badRows.length === 1 ? "row" : "rows"} ${list}.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Review of a set (admin Review drawer). Approve, reject and publish move the WHOLE set; an edit makes a new set version
// of a published set. The database (fn_transition_passage_set / fn_publish_passage_set / fn_save_passage_set) refuses a
// single question of a set on its own.
// ---------------------------------------------------------------------------------------------------------------------

/** the extra check a set has on top of the six of one question (the database needs passage_checked to approve a set) */
export const PASSAGE_SET_CHECK = { id: "passage_checked", label: "Passage text checked (spelling, no missing lines, our own copy or a real past paper)" } as const;

export const PASSAGE_KIND_LABEL: Record<PassageKind, string> = { reading: "Reading comprehension", cloze: "Cloze test" };

const SET_STAGE: Record<string, string> = {
  DRAFT: "a draft",
  IN_REVIEW: "in review",
  CHANGES_REQUESTED: "waiting for changes",
  APPROVED: "approved",
  PUBLISHED: "published",
  REJECTED: "rejected",
  SUPERSEDED: "replaced by a newer version",
};

/** the stage moves a set may make (fn_transition_passage_set) */
export const SET_TRANSITIONS: Record<string, readonly string[]> = {
  DRAFT: ["IN_REVIEW"],
  IN_REVIEW: ["CHANGES_REQUESTED", "APPROVED", "REJECTED"],
  CHANGES_REQUESTED: ["DRAFT"],
};

/** a refused set move in plain words */
export function setTransitionRefusal(from: string, to: string): string {
  const stage = SET_STAGE[from] ?? "at another stage";
  if (to === "PUBLISHED") return from === "PUBLISHED" ? "This set is already published." : `Only an approved set can be published. This set is ${stage}.`;
  if (from === "PUBLISHED") return "This set is already published. Edit it to make a new version of the set.";
  if (from === "SUPERSEDED") return "This set version was replaced by a newer one. Open the newest version.";
  if (from === "REJECTED") return "This set was rejected. It cannot be reviewed again.";
  if (to === "APPROVED" && (from === "DRAFT" || from === "CHANGES_REQUESTED")) return "Send this set for review first.";
  if (to === "IN_REVIEW") return `This set is ${stage}, so it cannot be sent for review.`;
  return `This set is ${stage}, so this is not possible. Reload to see its stage.`;
}

/** the plain text for an error code of the set functions; `raw` is the database's own sentence after the code */
export function setErrorMessage(code: string | null | undefined, raw?: string | null, ctx: { from?: string; to?: string } = {}): string {
  const said = String(raw ?? "").replace(/^[A-Z0-9_]+:\s*/, "").trim();
  const sentence = said ? `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? "" : "."}` : "";
  switch (code) {
    case "QF_ILLEGAL_TRANSITION":
      return ctx.from && ctx.to ? setTransitionRefusal(ctx.from, ctx.to) : "This is not possible for the set's current stage. Reload to see its stage.";
    case "QF_CHECKLIST_REQUIRED":
      return "Tick every check before you approve the set.";
    case "QF_NOTES_REQUIRED":
      return "Write a short reason first.";
    case "QF_SECOND_REVIEWER_REQUIRED":
      return "You approved this set yourself, so another admin has to publish it.";
    case "QF_REVISION_EXISTS":
      return "This set already has an open version. Edit that one.";
    case "QF_PASSAGE_SET_BROKEN":
      return "This set is not complete: one of its questions is missing or at another stage. Nothing was changed.";
    case "QF_PASSAGE_SET_ONLY":
      return "A question of a set is reviewed, published and edited with its whole set.";
    case "QF_AUTO_CHECK_FAILED":
    case "QF_PASSAGE_LENGTH":
    case "QF_PASSAGE_SET_SIZE":
    case "QF_PASSAGE_DUPLICATE":
    case "QF_DUPLICATE":
    case "QF_CONFLICTING_ANSWER":
    case "QF_ITEM_INVALID":
    case "QF_KEY_INVALID":
    case "GATES_FAILED":
      return sentence || "The set was not saved. Nothing was changed.";
    case "QF_VERSION_NOT_FOUND":
      return "This set no longer exists. Reload the list.";
    case "QF_ADMIN_ONLY":
      return "Only an admin can do this.";
    case "QF_ACTOR_REQUIRED":
    case "UNAUTHORIZED":
      return "Sign in again as an admin or staff member.";
    default:
      return "The change did not go through. Nothing was changed. Reload and try again.";
  }
}

/** the passage cells of a bulk-import row (sent with the row; app/(site)/admin/actions.ts passes every cell on unchanged) */
export interface PassageCells {
  passage_key?: string;
  passage_text?: string;
  passage_title?: string;
  passage_kind?: string;
}
