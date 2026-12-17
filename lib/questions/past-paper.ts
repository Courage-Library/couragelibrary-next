/**
 * IMPORTER-POLISH-B — the one place for the past-paper details of a question: exam date, shift, "% answered right" and the
 * time-sensitive cell. Pure and client-safe: the importer page shows what the server will store, the server decides.
 * The database checks date and shift again (migration 174). Gate: scripts/test_importer_polish_b.cjs.
 */
import type { QuestionDifficulty } from "@/types/question-factory";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** a cell's value, or what is wrong with it; an empty cell is the value null */
export type Cell<T> = { ok: true; value: T | null } | { ok: false; error: string };
const value = <T>(v: T | null): Cell<T> => ({ ok: true, value: v });
const wrong = (error: string): { ok: false; error: string } => ({ ok: false, error });
const text = (raw: unknown) => String(raw ?? "").trim();

function isoDay(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (year < 1950 || d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

/** "22 Oct 2026" or "2026-10-22". 10/11/2026 is refused: it can be read as two different days. */
export function parseExamDate(raw: unknown): Cell<string> {
  const s = text(raw);
  if (!s) return value<string>(null);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const words = /^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(s);
  let day: string | null = null;
  if (iso) day = isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  else if (words) {
    const name = words[2].toLowerCase();
    const month = MONTH_NAMES.findIndex((m) => m === name || m.slice(0, 3) === name || (m === "september" && name === "sept"));
    if (month >= 0) day = isoDay(Number(words[3]), month + 1, Number(words[1]));
  }
  return day ? value(day) : wrong(`exam_date "${s}" must be a date like 22 Oct 2026 or 2026-10-22.`);
}

/** 1 to 6; "Shift 2" is 2 */
export function parseShift(raw: unknown): Cell<number> {
  const s = text(raw);
  if (!s) return value<number>(null);
  const m = /^(?:shift[ -]?)?([1-6])$/i.exec(s);
  return m ? value(Number(m[1])) : wrong(`shift "${s}" must be a number from 1 to 6.`);
}

/** the share of candidates who answered right, 0 to 100 ("65.79" or "65.79%") */
export function parseRightPct(raw: unknown): Cell<number> {
  const s = text(raw);
  if (!s) return value<number>(null);
  const m = /^(\d{1,3}(?:\.\d{1,4})?) ?%?$/.exec(s);
  return m && Number(m[1]) <= 100 ? value(Number(m[1])) : wrong(`right_pct "${s}" must be a number from 0 to 100.`);
}

/** yes / no, true / false, 1 / 0; empty = no */
export function parseTimeSensitive(raw: unknown): Cell<boolean> {
  const s = text(raw).toLowerCase();
  if (["", "no", "false", "0"].includes(s)) return value(false);
  if (["yes", "true", "1"].includes(s)) return value(true);
  return wrong(`time_sensitive "${text(raw)}" must be yes or no.`);
}

/** owner's rule: easy from 60 % right, medium from 30 %, hard below */
export function difficultyFromRightPct(pct: number): QuestionDifficulty {
  return pct >= 60 ? "easy" : pct >= 30 ? "medium" : "hard";
}

/** today in India ("2026-12-17") */
export const indiaToday = (now: Date = new Date()): string => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** the rule that needs the paper's year: not in the future, and held in that year or the next (a 2026 paper in January 2027) */
export function examDateProblem(date: string, year: number, today: string = indiaToday()): string | null {
  if (date > today) return `exam_date ${date} is in the future.`;
  const y = Number(date.slice(0, 4));
  return y === year || y === year + 1 ? null : `exam_date ${date} does not fit the past paper's year ${year}.`;
}

export interface PastPaper {
  examTitle: string;
  year: number;
  /** "2026-10-22" */
  examDate?: string | null;
  shift?: number | null;
}

/** "PYQ · SSC CGL 2026 · 22 Oct · Shift 2"; an unknown date or shift is left out; a day of another year shows its year */
export function pastPaperTag(p: PastPaper): string {
  const parts = ["PYQ", `${p.examTitle} ${p.year}`];
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(p.examDate ?? "");
  if (d) parts.push(`${Number(d[3])} ${MONTHS[Number(d[2]) - 1]}${Number(d[1]) === p.year ? "" : ` ${d[1]}`}`);
  if (p.shift) parts.push(`Shift ${p.shift}`);
  return parts.join(" · ");
}

/** a question's question_sources rows (an embed may be one object) → its tag, or null when it is not from a past paper */
export function sourceTag(rows: unknown): string | null {
  const list = (Array.isArray(rows) ? rows : rows ? [rows] : []) as Array<{ source_type?: string | null; exam_name?: string | null; year?: number | null; exam_date?: string | null; shift?: number | null }>;
  const s = list.find((r) => r.source_type === "PYQ" && r.exam_name && r.year);
  return s ? pastPaperTag({ examTitle: s.exam_name as string, year: s.year as number, examDate: s.exam_date, shift: s.shift }) : null;
}

/** the columns sourceTag() reads, for a select string */
export const SOURCE_TAG_COLUMNS = "source_type, exam_name, year, exam_date, shift";
