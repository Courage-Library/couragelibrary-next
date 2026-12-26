/**
 * ROW-NUMBERS — the bulk importer's row numbers and its skipped rows, display only (pure, client-safe: no data access, no
 * React). Gate: scripts/test_row_numbers.cjs.
 *
 * One numbering everywhere: the first question of the CSV is row 1 (the header is row 0), as in step 3's table.
 * The server numbers the rows of ONE call from 1 and the page sends the CSV in slices, so every number it answers
 * ("Row 3: …", `batch item "row-3"`) belongs to its slice; here it gets the slice's start added.
 * Nothing here decides anything about the import: it reads the lines the unchanged import wrote (its function is
 * byte-pinned). A line that cannot be read for certain gets no invented number: it goes to `unread` and is shown as it is.
 */
import { parseCSV } from "@/lib/admin/csv-parser";
import { checksForSlice, classifyRow, splitRowLine, type RowCheck } from "@/lib/admin/bulk-check";

export interface ImportLog {
  type: "ok" | "err";
  message: string;
}

export interface SkippedRow {
  /** 1 = the first question of the CSV */
  row: number;
  /** the server's reasons (gate prefixes kept; the page shows them in plain words) */
  reasons: string[];
}

export interface SkippedRows {
  rows: SkippedRow[];
  /** lines whose rows could not be told apart, as the import wrote them */
  unread: string[];
}

/** the import stopped in this slice: its rows may be in the bank */
export const NO_ANSWER = "The server's answer did not arrive. This row may have been saved: look in Review before you import it again.";
/** the server took no row of this slice and gave no row a reason (a refused session) */
export const NOT_TAKEN = "The server did not take this row. Check that you are signed in as an admin, then import it again.";

/** `batch item "row-3"` of the slice that starts after `offset` rows → `batch item "row-23"`; PASSAGE-GROUPS P1: "Set X is skipped
 *  because of row 3." too */
export function realRowRefs(text: string, offset: number): string {
  return text
    .replace(/(batch item "row-)(\d+)"/g, (_, lead: string, n: string) => `${lead}${Number(n) + offset}"`)
    .replace(/(is skipped because of rows? )([\d, and]+)\./g, (_, lead: string, list: string) => `${lead}${list.replace(/\d+/g, (n) => String(Number(n) + offset))}.`);
}

/** the check's answer for the slice that starts after `offset` rows: the same checks, their reasons name the CSV's rows */
export function checksAt(offset: number, sliceLength: number, errors: string[], warnings: string[] = []): RowCheck[] {
  const real = (m: string) => realRowRefs(m, offset);
  return checksForSlice(sliceLength, errors, warnings).map((c) => ({ ...c, reasons: c.reasons.map(real), warnings: c.warnings.map(real) }));
}

const RANGE = /^Rows (\d+)–(\d+): ([\s\S]*)$/;
const REJECTED = /^(\d+) rejected — ([\s\S]*)$/;

/** "Row 3: …; Row 5: …" of one slice → the rows with their real numbers; null when the rows cannot be told apart */
function readRejected(count: number, text: string, from: number, to: number): Array<[number, string]> | null {
  const out: Array<[number, string]> = [];
  for (const line of text.split(/; (?=Row \d+: )/)) {
    const p = splitRowLine(line);
    const row = p ? p[0] + from - 1 : 0;
    if (!p || row < from || row > to || (out.length > 0 && row <= out[out.length - 1][0])) return null;
    out.push([row, realRowRefs(p[1], from - 1)]);
  }
  return out.length === count ? out : null;
}

/** every row the import did not save, with its real number and its reasons, across all slices. `slice` = the slice size, or
 *  (PASSAGE-GROUPS P1: a slice never splits a set) the slices themselves as [start, end) pairs (lib/questions/passage-set.ts) */
export function skippedRows(logs: ReadonlyArray<ImportLog>, total: number, slice: number | ReadonlyArray<readonly [number, number]>): SkippedRows {
  const rows: SkippedRow[] = [];
  const unread: string[] = [];
  if (logs.length === 0) return { rows, unread };
  const bounds: Array<readonly [number, number]> =
    typeof slice === "number" ? Array.from({ length: Math.ceil(total / slice) }, (_, k) => [k * slice, Math.min((k + 1) * slice, total)] as const) : [...slice];
  for (const [start, end] of bounds) {
    const from = start + 1;
    const to = end;
    const all = (reason: string) => {
      for (let row = from; row <= to; row++) rows.push({ row, reasons: [reason] });
    };
    const lines = logs.flatMap((l) => {
      const m = RANGE.exec(l.message);
      return m && Number(m[1]) === from && Number(m[2]) === to ? [{ message: l.message, text: m[3] }] : [];
    });
    if (lines.length === 0) {
      all(NOT_TAKEN);
      continue;
    }
    let seen = 0;
    const found: SkippedRow[] = [];
    let readable = true;
    let broken = false;
    for (const l of lines) {
      const saved = /^(\d+) questions saved as DRAFT/.exec(l.text);
      const rejected = REJECTED.exec(l.text);
      if (saved) seen += Number(saved[1]);
      else if (rejected) {
        const read = readRejected(Number(rejected[1]), rejected[2], from, to);
        seen += Number(rejected[1]);
        if (read) found.push(...read.map(([row, text]) => ({ row, reasons: classifyRow(text).reasons })));
        else readable = false;
      } else broken = true;
    }
    if (broken) all(NO_ANSWER);
    else if (readable && seen === to - from + 1) rows.push(...found);
    else unread.push(...lines.map((l) => l.message));
  }
  return { rows, unread };
}

/** a line of "What the import said" with the CSV's row numbers; a line that cannot be read stays as it is */
export function realLog(message: string): string {
  const m = RANGE.exec(message);
  const r = m && REJECTED.exec(m[3]);
  if (!m || !r) return message;
  const read = readRejected(Number(r[1]), r[2], Number(m[1]), Number(m[2]));
  return read ? `Rows ${m[1]}–${m[2]}: ${r[1]} rejected — ${read.map(([row, text]) => `Row ${row}: ${text}`).join("; ")}` : message;
}

/** a line of "CSV checks": the page's structural check counts the header as row 1; shown like the table (first question = 1) */
export function checkLabel(text: string): string {
  return text.replace(/^Row (\d+): /, (_, n: string) => `Row ${Number(n) - 1}: `);
}

/** the CSV text → its records exactly as written, the header first; the same quoting and empty-line rules as parseCSV */
export function csvRecords(raw: string): string[] {
  const text = raw.trim();
  const out: string[] = [];
  let start = 0;
  let filled = false;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] !== '"') quoted = false;
      else {
        if (c === '"') i++; // "" = one quote
        if (c.trim()) filled = true;
      }
    } else if (c === '"') quoted = true;
    else if (c === "\n" || (c === "\r" && text[i + 1] === "\n")) {
      if (filled) out.push(text.slice(start, i));
      if (c === "\r") i++;
      start = i + 1;
      filled = false;
    } else if (c !== "," && c.trim()) filled = true;
  }
  if (filled) out.push(text.slice(start));
  return out;
}

/** the header and the given rows (1 = the first question), each exactly as in the CSV; null when they cannot be matched */
export function rowsAsCsv(raw: string, rows: ReadonlyArray<number>, total: number): string | null {
  const records = csvRecords(raw);
  if (rows.length === 0 || records.length !== total + 1 || parseCSV(raw).data.length !== total) return null;
  if (rows.some((n) => !Number.isInteger(n) || n < 1 || n > total)) return null;
  return [records[0], ...rows.map((n) => records[n])].join("\n");
}
