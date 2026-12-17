/**
 * IMAGE-SLOTS (decision 158, stage A; mockup approved 16 Dec 2026) — image markers in the bulk importer's CSV. Pure and
 * client-safe (no data access, no React). Gate: scripts/test_image_slots.cjs (IMAGE-SLOTS).
 *
 * The AI writes a MARKER where a question has a picture; the person adds each picture into its slot in the browser; the
 * marker is then replaced by the uploaded picture's link, and only that resolved CSV is checked and imported. The server
 * and its 5 gates are unchanged.
 *
 *   [IMAGE R-Q4]     the figure of question 4, alone in question_image
 *   [IMAGE R-Q2-A]   the picture of option A of question 2, alone in that option (or in its "image")
 *   code = 1–3 capitals (Reasoning R, Maths M, General Awareness G, English E, Hindi H, others their first letter);
 *   question number = 1–999
 *
 * The server refuses a leftover marker only where it expects an image. In an option of a text / mixed row, or in the
 * question text, the marker would be imported as TEXT and students would see it. So this module fails closed: any text
 * that looks like a marker, anywhere in a row, is either a slot or a problem, and both an open slot and a problem block the
 * whole import. Nothing is corrected automatically (owner): the message says what to write.
 *
 * Blocks: 1 an empty slot · 2 a marker not written correctly · 3 one marker used twice · 4 a marker in the wrong place ·
 *         5 two question numbers in one row · 6 picture options in a row that is not image / mixed
 * Warns:  7 the code is not the section's · 8 the text mentions a figure but there is no marker · 9 one picture used twice
 * IMPORTER-FIXPACK (F22, F24): a marker used again in a LATER row keeps its slot in the first row; only the later row is
 *   flagged (it must change), in step 2 and in step 3. (F23) Step 2 and step 3 read ONE picture rule (pictureRules): the same
 *   picture on two options of ONE question = that row is skipped (Gate 1 refuses it, unchanged); the same picture in two
 *   different questions = a warning in both steps.
 */

type Row = Record<string, string>;
export const OPTION_KEYS = ["A", "B", "C", "D"] as const;
export type OptionKey = (typeof OPTION_KEYS)[number];

const MARKER = /^\[IMAGE ([A-Z]{1,3})-Q([1-9]\d{0,2})(?:-([A-D]))?\]$/;
/** anything that looks like a marker, also when it is written wrongly */
const LOOKS = [/\[\s*image\b/i, /\bIMAGE[\s:_-]*[A-Za-z]{0,3}[\s_-]*Q[\s_-]*\d/, /\bimage[\s:_]*[a-z]{1,3}\s*-\s*q\s*\d/i];
export const looksLikeMarker = (text: unknown): boolean => LOOKS.some((r) => r.test(String(text ?? "")));

export const markerText = (name: string) => `[IMAGE ${name}]`;

/** the last guard before an import: does any cell still hold marker-like text? */
export const hasLeftoverMarker = (rows: ReadonlyArray<Row>): boolean => rows.some((r) => Object.values(r).some(looksLikeMarker));

/** the marker's section code (owner, 16 Dec): R / M / G / E / H, any other section its first letter */
export function sectionCode(sectionName: string): string {
  const s = String(sectionName ?? "");
  if (/reason|intelligence/i.test(s)) return "R";
  if (/hindi|हिन्दी|हिंदी/i.test(s)) return "H";
  if (/english/i.test(s)) return "E";
  if (/math|quant|numerical|arithmetic/i.test(s)) return "M";
  if (/general|\bgk\b/i.test(s)) return "G";
  return /[a-z]/i.exec(s)?.[0].toUpperCase() ?? "Q";
}

export interface Slot {
  /** "R-Q2" / "R-Q2-A" — unique in the CSV */
  name: string;
  row: number;
  /** null = the question's figure */
  option: OptionKey | null;
  label: string;
  /** IMPORTER-FIXPACK (F22): how many good uses of this marker the CSV has (the first one is this slot's) */
  uses?: number;
}
export type ProblemKind = "malformed" | "duplicate" | "place" | "numbers" | "type";
export interface Problem {
  kind: ProblemKind;
  /** the sentence in bold, then what to do; text between ` ` is shown as code */
  lead: string;
  rest: string;
  rows: Array<{ row: number; text: string }>;
  /** where it is in the CSV text: the n-th time this text appears (from 0) */
  find: { text: string; nth: number };
}
export interface Warning {
  kind: "code" | "missing" | "samePicture" | "samePictureInRow";
  row: number;
  /** every row it is about, when there are several */
  rows?: number[];
  text: string;
}
export interface MarkerScan {
  slots: Slot[];
  problems: Problem[];
  warnings: Warning[];
  /** every marker-like text in the CSV, right or wrong */
  markers: number;
}

interface Found {
  row: number;
  /** "question_image" | "A".."D" (an option that is a picture) | null = a place that cannot hold a picture */
  at: "question_image" | OptionKey | null;
  where: string;
  text: string;
}

const COLUMN_NAME: Record<string, string> = { question_text: "the question text", explanation: "the explanation", options: "the options" };
const typeOf = (r: Row) => (r.options_type ?? "").trim().toLowerCase();

function readOptions(raw: string | undefined): Record<string, unknown> | null {
  try {
    const o = JSON.parse(raw ?? "");
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** every place of a row that holds marker-like text */
function findIn(r: Row, row: number): Found[] {
  const out: Found[] = [];
  for (const [col, value] of Object.entries(r)) {
    if (!looksLikeMarker(value)) continue;
    const options = col === "options" ? readOptions(value) : null;
    if (col === "question_image") out.push({ row, at: "question_image", where: "question_image", text: value.trim() });
    else if (!options) out.push({ row, at: null, where: COLUMN_NAME[col] ?? col, text: value.trim() });
    else {
      const before = out.length;
      for (const [k, v] of Object.entries(options)) {
        const key = OPTION_KEYS.find((o) => o === k) ?? null;
        const where = `option ${k}`;
        if (v && typeof v === "object") {
          for (const [part, t] of Object.entries(v as Record<string, unknown>)) {
            if (looksLikeMarker(typeof t === "string" ? t : JSON.stringify(t))) out.push({ row, at: part === "image" ? key : null, where: part === "image" ? where : `the text of ${where}`, text: String(t).trim() });
          }
        } else if (looksLikeMarker(v)) out.push({ row, at: key, where, text: String(v).trim() });
      }
      // marker-like text that is not in an option's value (a key, a broken cell): still never ignored
      if (out.length === before) out.push({ row, at: null, where: "the options", text: value.trim() });
    }
  }
  return out;
}

const nameOf = (base: string, at: Found["at"]) => (at === null || at === "question_image" ? base : `${base}-${at}`);
const short = (t: string) => (t.length > 60 ? `${t.slice(0, 60)}…` : t).replace(/`/g, "'");
/** the marker-like part of a text, as it stands in the CSV */
const excerpt = (t: string) => /\[\s*image\b[^\][\n"]*\]?/i.exec(t)?.[0] ?? short(t);
const words = (n: ReadonlyArray<string | number>) => (n.length < 2 ? `${n[0]}` : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);
/** "Row 8" / "Rows 2, 4 and 8" (from row indexes) */
export const rowLabel = (rows: number[]) => `${rows.length === 1 ? "Row" : "Rows"} ${words(rows.map((r) => r + 1))}`;

/** what the person probably meant, for the message only (never applied); null = no safe guess */
function guess(text: string, at: Found["at"], r: Row): string | null {
  const m = /(?:image[\s:_-]*)?(?:\b|_|:)([A-Za-z]{1,3})?[\s_-]*Q[\s_-]*0*([1-9]\d{0,2})(?!\d)/i.exec(text.replace(/^\W*image/i, "image "));
  if (!m) return null;
  return markerText(nameOf(`${(m[1] ?? sectionCode(r.section_name ?? "")).toUpperCase()}-Q${m[2]}`, at));
}

const FIGURE_WORDS = /\b(?:(?:given|following|below|above|shown)\s+(?:figure|diagram|image|picture|venn diagram|pie chart|bar graph|graph|dice|chart)s?|the (?:figure|diagram|picture)s?|(?:figure|diagram|image|picture|graph|chart)s?\s+(?:given|shown|below|above))\b/i;

/** The CSV's markers: its slots, what blocks the import and what is only worth a look. `rows` = the CSV as pasted. */
export function scanMarkers(rows: ReadonlyArray<Row>): MarkerScan {
  const slots: Slot[] = [];
  const problems: Problem[] = [];
  const warnings: Warning[] = [];
  const found = rows.flatMap((r, i) => findIn(r, i));
  const seen = new Map<string, number>();
  const nth = (text: string) => {
    const n = seen.get(text) ?? 0;
    seen.set(text, n + 1);
    return n;
  };
  const add = (kind: ProblemKind, row: number, find: Problem["find"], lead: string, rest: string, rowText: string) => problems.push({ kind, lead: `Row ${row + 1}: ${lead}`, rest, find, rows: [{ row, text: rowText }] });

  const good: Array<Found & { name: string; base: string; find: Problem["find"] }> = [];
  for (const f of found) {
    const text = excerpt(f.text);
    const find = { text, nth: nth(text) };
    const code = `\`${short(text)}\``;
    const m = MARKER.exec(f.text);
    if (f.at === null) {
      const rest = f.where === "the options" ? "The options could not be read. Check the quotes in that cell." : "A picture goes in `question_image`, or is an option of its own.";
      add("place", f.row, find, `a marker is in ${f.where}.`, `${code} cannot be a picture there. ${rest}`, `${code} is in ${f.where}, where it cannot be a picture.`);
    } else if (!m) {
      const alone = /\[IMAGE [A-Z]{1,3}-Q[1-9]\d{0,2}(?:-[A-D])?\]/.exec(f.text);
      if (alone) add("malformed", f.row, find, "a marker must be alone in its cell.", `Remove the other text around ${code}.`, `${code} must be alone in its cell.`);
      else {
        const g = guess(f.text, f.at, rows[f.row]);
        const fix = g ? `\`${g}\`` : `the form \`${markerText(nameOf("R-Q4", f.at))}\``;
        add("malformed", f.row, find, "this marker is not written correctly.", `${code} should be ${fix}.`, `${code} is not written correctly. Write ${fix}.`);
      }
    } else {
      const base = `${m[1]}-Q${m[2]}`;
      const name = nameOf(base, f.at);
      if (markerText(name) !== f.text) {
        const of = m[3] ? `for option ${m[3]}` : "for the question's figure";
        add("place", f.row, find, `${f.where} has the marker ${of}.`, `Write \`${markerText(name)}\` there, not ${code}.`, `${code} is in ${f.where}. Write \`${markerText(name)}\`.`);
      } else good.push({ ...f, name, base, find });
    }
  }

  /** the uses that get no slot (each a problem, or part of one) */
  const bad = new Set<(typeof good)[number]>();
  // 3 · one marker, one picture. IMPORTER-FIXPACK (F22, F24): the FIRST row keeps the marker and its slot; a later row that uses it
  // again is the one to change (one message per later row; options A–D copied with their question: one message)
  const uses = new Map<string, typeof good>();
  for (const g of good) uses.set(g.name, [...(uses.get(g.name) ?? []), g]);
  const numbers = new Set(good.map((g) => g.base));
  const told = new Set<string>();
  for (const [name, u] of uses) {
    if (u.length < 2) continue;
    const at = [...new Set(u.map((x) => x.row))];
    const code = `\`${markerText(name)}\``;
    if (at.length === 1) {
      // twice in one row: which one is meant cannot be told — no slot
      u.forEach((g) => bad.add(g));
      problems.push({ kind: "duplicate", lead: `Row ${at[0] + 1} uses the same marker twice.`, rest: `${code} can be used once.`, rows: [{ row: at[0], text: `${code} is used twice.` }], find: u[u.length - 1].find });
      continue;
    }
    const first = at[0];
    u.filter((g) => g.row !== first).forEach((g) => bad.add(g));
    for (const later of at.slice(1)) {
      const key = `${u[0].base}:${first}:${later}`;
      if (told.has(key)) continue;
      told.add(key);
      const own = [later + 1, ...Array.from({ length: 999 }, (_, i) => i + 1)].map((n) => `${u[0].base.split("-Q")[0]}-Q${n}`).find((b) => !numbers.has(b));
      if (own) numbers.add(own);
      const free = own ? `, for example \`${markerText(nameOf(own, u[0].at))}\`` : "";
      problems.push({
        kind: "duplicate",
        lead: `Row ${later + 1} uses a marker of row ${first + 1}.`,
        rest: `${code} belongs to row ${first + 1}. Give row ${later + 1} its own number${free}.`,
        rows: [{ row: later, text: `${code} is already used in row ${first + 1}. Give this row its own number${free}.` }],
        find: u.filter((g) => g.row === later).slice(-1)[0].find,
      });
    }
  }

  rows.forEach((r, i) => {
    const mine = good.filter((g) => g.row === i).sort((a, b) => Number(b.at === "question_image") - Number(a.at === "question_image")); // the figure first
    // 5 · one row = one question number
    const bases = [...new Set(mine.map((g) => g.base))];
    if (bases.length > 1) {
      mine.forEach((g) => bad.add(g));
      const names = bases.map((b) => `\`${markerText(b)}\``).join(" and ");
      add("numbers", i, mine.find((g) => g.base === bases[1])!.find, "its markers have two question numbers.", `It uses ${names}. One row is one question: use one number.`, `Its markers have two question numbers: ${names}.`);
    }
    // 6 · a picture option needs options_type image or mixed
    const pics = mine.filter((g) => g.at !== "question_image");
    const type = typeOf(r);
    if (pics.length > 0 && type !== "image" && type !== "mixed") {
      pics.forEach((g) => bad.add(g));
      const want = pics.length === OPTION_KEYS.length ? "image" : "mixed";
      add("type", i, pics[0].find, `${pics.length === 1 ? "an option is a picture" : "the options are pictures"}, but the row says ${type || "nothing"}.`, `Change its \`options_type\` to \`${want}\`.`, `${pics.length === 1 ? "An option is a picture" : "The options are pictures"}, but the row says ${type || "nothing"}. Change \`options_type\` to \`${want}\`.`);
    }
    // 7 · the section's code (a warning: the picture still reaches this row)
    const want = sectionCode(r.section_name ?? "");
    const other = (r.section_name ?? "").trim() ? mine.find((g) => g.base.split("-Q")[0] !== want) : undefined;
    if (other) warnings.push({ kind: "code", row: i, text: `\`${markerText(other.name)}\` does not start with ${want}, the letter for ${r.section_name.trim()}. Check that this row belongs to this batch.` });
    // 8 · a figure is mentioned, but nothing shows one
    if (!found.some((f) => f.row === i) && !(r.question_image ?? "").trim() && typeOf(r) !== "image" && typeOf(r) !== "mixed" && FIGURE_WORDS.test(r.question_text ?? "")) {
      warnings.push({ kind: "missing", row: i, text: "The question mentions a figure, but it has no marker. If it needs a picture, add a marker to `question_image`." });
    }
  });

  const slotted = new Set<string>();
  for (const g of good) {
    if (bad.has(g) || slotted.has(g.name)) continue;
    slotted.add(g.name);
    const option = g.at === "question_image" ? null : g.at;
    slots.push({ name: g.name, row: g.row, option, label: option ? `Option ${option}` : "Question figure", uses: uses.get(g.name)?.length ?? 1 });
  }
  // question order, the figure before its options
  slots.sort((a, b) => a.row - b.row || (a.option ?? "").localeCompare(b.option ?? ""));
  problems.sort((a, b) => a.rows[a.rows.length - 1].row - b.rows[b.rows.length - 1].row || a.rows[0].row - b.rows[0].row);
  return { slots, problems, warnings, markers: found.length };
}

// ------------------------------------------------------------------ the pictures in the slots

export interface Fill {
  url: string;
  /** the question this picture was added to (rowSignature) */
  sig: string;
  note?: string;
}
export type Fills = Record<string, Fill>;

/**
 * Which question a picture belongs to. A new batch starts again at Q1, so the marker's name alone would put an old picture on
 * a new question: the picture only counts while the row's question, options, answer and explanation are the same (a
 * corrected marker, topic, difficulty or options_type does not matter).
 */
export function rowSignature(r: Row): string {
  const plain = (s: string | undefined) => String(s ?? "").replace(/\[\s*image\b[^\][\n"]*\]?/gi, "[]").toLowerCase().replace(/\s+/g, " ").trim();
  return [r.question_text, r.options, r.correct_answer, r.explanation].map(plain).join("\u0001");
}

export interface SlotState extends Slot {
  url: string | null;
  note?: string;
  /** a picture is there, but its row changed since: it counts only after "Keep" */
  old: string | null;
}
export function slotStates(scan: MarkerScan, rows: ReadonlyArray<Row>, fills: Fills): SlotState[] {
  return scan.slots.map((s) => {
    const f = fills[s.name];
    const fits = !!f && f.sig === rowSignature(rows[s.row]);
    return { ...s, url: fits ? f.url : null, note: fits ? f.note : undefined, old: f && !fits ? f.url : null };
  });
}

/** the CSV with each filled marker replaced by its picture's link; every other character stays as it was pasted.
 *  IMPORTER-FIXPACK (F22): a marker that a later row uses again is replaced in its FIRST place only (the slot's row comes first
 *  in the CSV), and only when every place it appears is one of its known uses; the later copy stays and keeps that row blocked. */
export function resolveMarkers(csv: string, states: ReadonlyArray<SlotState>): string {
  let out = csv;
  for (const s of states) {
    const parts = s.url ? out.split(markerText(s.name)) : [];
    if (parts.length === 2) out = parts.join(s.url as string);
    else if (s.url && (s.uses ?? 1) > 1 && parts.length === (s.uses ?? 1) + 1) out = [parts[0], parts.slice(1).join(markerText(s.name))].join(s.url);
  }
  return out;
}

/**
 * 9 · IMPORTER-FIXPACK (F23, owner): the ONE picture rule of step 2 and step 3.
 *   the same picture on two or more options of ONE question → that row is skipped (Gate 1 refuses it, unchanged): kind samePictureInRow
 *   the same picture in different questions → a warning only (it imports): kind samePicture
 */
export function pictureRules(states: ReadonlyArray<SlotState>): Warning[] {
  const by = new Map<string, SlotState[]>();
  for (const s of states) if (s.url) by.set(s.url, [...(by.get(s.url) ?? []), s]);
  const out: Warning[] = [];
  for (const u of by.values()) {
    if (u.length < 2) continue;
    const rows = [...new Set(u.map((s) => s.row))];
    for (const row of rows) {
      const options = u.filter((s) => s.row === row && s.option !== null).map((s) => s.option as string).sort();
      if (options.length > 1) out.push({ kind: "samePictureInRow", row, text: `the same picture is used for options ${options.length === 4 ? "A–D" : words(options)}. This row will be skipped; give each option its own picture.` });
    }
    if (rows.length > 1) out.push({ kind: "samePicture", row: rows[0], rows, text: `${words(u.map((s) => `\`${markerText(s.name)}\``))} have the same picture. Check that it is right for each of them.` });
  }
  return out;
}
/** the warnings of pictureRules (kept for step 2's list) */
export const samePictures = pictureRules;

/** the marker problems of each row, in the check's words (row index → texts) */
export function rowIssues(scan: MarkerScan, states: ReadonlyArray<SlotState>): Map<number, { texts: string[]; fix: "csv" | "picture" }> {
  const out = new Map<number, { texts: string[]; fix: "csv" | "picture" }>();
  for (const p of scan.problems) for (const r of p.rows) out.set(r.row, { texts: [...(out.get(r.row)?.texts ?? []), r.text], fix: "csv" });
  const empty = new Map<number, SlotState[]>();
  for (const s of states) if (!s.url) empty.set(s.row, [...(empty.get(s.row) ?? []), s]);
  for (const [row, e] of empty) {
    const has = out.get(row);
    const names = e.map((s) => `\`${markerText(s.name)}\``).join(", ");
    const text =
      e.length === 1
        ? `The marker ${names} still has no picture. Students would see this text instead of the picture for ${e[0].option ? `option ${e[0].option}` : "the question"}.`
        : `${e.length} markers still have no picture: ${names}.`;
    out.set(row, { texts: [...(has?.texts ?? []), text], fix: has?.fix ?? "picture" });
  }
  return out;
}

/** why the import is blocked, in one line; null = not blocked by markers */
export function blockText(problems: number, empty: number, uploading: number): string | null {
  const parts = [
    empty > 0 ? `${empty} empty slot${empty === 1 ? "" : "s"}` : "",
    problems > 0 ? `${problems} marker problem${problems === 1 ? "" : "s"}` : "",
    uploading > 0 ? `${uploading} picture${uploading === 1 ? "" : "s"} still uploading` : "",
  ].filter(Boolean);
  return parts.length > 0 ? `Import is blocked: ${parts.length > 2 ? `${parts[0]}, ${parts[1]} and ${parts[2]}` : parts.join(" and ")}` : null;
}

// ------------------------------------------------------------------ kept in this browser (a refresh keeps the work)

export const SAVED_KEY = "cl-bulk-image-slots-1";
const SAVED_DAYS = 7;
export function packSaved(csv: string, fills: Fills, now: number): string {
  return JSON.stringify({ at: now, csv, fills });
}
/** null for anything that is not a fresh, well-formed save */
export function readSaved(raw: string | null, now: number): { csv: string; fills: Fills } | null {
  try {
    const s = JSON.parse(raw ?? "") as { at?: unknown; csv?: unknown; fills?: unknown };
    if (!s || typeof s.at !== "number" || now - s.at > SAVED_DAYS * 86_400_000 || typeof s.csv !== "string" || !s.csv.trim() || !s.fills || typeof s.fills !== "object") return null;
    const fills: Fills = {};
    for (const [name, f] of Object.entries(s.fills as Record<string, Partial<Fill> | null>)) {
      if (MARKER.test(markerText(name)) && f && typeof f.url === "string" && /^https:\/\/[^\s"'<>\\]+$/.test(f.url) && typeof f.sig === "string") fills[name] = { url: f.url, sig: f.sig, ...(typeof f.note === "string" ? { note: f.note } : {}) };
    }
    return { csv: s.csv, fills };
  } catch {
    return null;
  }
}
