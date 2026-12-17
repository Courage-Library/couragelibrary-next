/**
 * CYCLE-AI-PREFILL (owner, 2026-12-18): reads the AI's pasted answer STRICTLY. The pasted text is untrusted: it is only
 * parsed (never run, never rendered as HTML), and it only ever proposes values for the form — nothing here saves.
 *   - the JSON may come with or without its ```json fence (lib/prompts/paste-extract.ts takes the one JSON object)
 *   - unknown keys are ignored; a missing field = no value
 *   - a wrong type, an impossible date, the wrong exam / year, or broken JSON → ONE plain message and nothing is filled
 *   - a value is used only when its source_url is https AND on the exam's official list (lib/admin/cycle-ai-sources.ts);
 *     otherwise it is left out and marked "Not from an official source". official_notice_url: the same rule on itself.
 * Pure: no React, no env, no network.
 */
import { extractJson, PASTE_MAX_BYTES } from "@/lib/prompts/paste-extract";
import { isNoticeUrl, isRealDay, POSTS_MAX } from "@/lib/admin/cycle-input";
import { isOfficialUrl } from "@/lib/admin/cycle-ai-sources";
import { AI_DATE_FIELDS, AI_POSTS_FIELD } from "@/lib/admin/cycle-ai-prompt";

export type FillStatus = "filled" | "not-official";

export interface FieldFill {
  /** the reply's key */
  key: string;
  /** the form input name */
  name: string;
  label: string;
  status: FillStatus;
  /** the value to put in the input (only when status = filled) */
  value: string | null;
  tentative: boolean;
  quote: string | null;
  url: string | null;
}

export type ParsedReply =
  | { ok: true; fills: FieldFill[]; notes: string | null; anyTentativeDate: boolean }
  | { ok: false; message: string };

export interface ReplyExpect {
  examShortName: string;
  cycleYear: number;
  domains: readonly string[];
}

export const QUOTE_MAX = 300;
export const NOTES_MAX = 4000;

const NOTHING = "Nothing was filled.";
const fail = (why: string): ParsedReply => ({ ok: false, message: `${why} ${NOTHING}` });

/** plain one-line text: control characters removed, bounded */
export function plainText(v: string, max: number): string {
  return v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, max);
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === b.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function parseCycleReply(input: unknown, expect: ReplyExpect): ParsedReply {
  if (typeof input !== "string" || input.trim() === "") return fail("Paste the AI's answer first.");
  if (new TextEncoder().encode(input).length > PASTE_MAX_BYTES) return fail("This answer is too long.");
  const ex = extractJson(input);
  if (!ex.ok) return fail("This answer could not be read as one JSON block.");
  const d = ex.data;
  if (!isObj(d)) return fail("This answer could not be read as one JSON block.");

  // the right exam and year (owner decision E)
  if (typeof d.exam !== "string") return fail('The answer has no "exam" name.');
  if (!sameName(d.exam, expect.examShortName)) return fail(`This answer is for "${plainText(d.exam, 80)}", not ${expect.examShortName}.`);
  if (typeof d.cycle_year !== "number" || !Number.isInteger(d.cycle_year)) return fail('The answer has no valid "cycle_year".');
  if (d.cycle_year !== expect.cycleYear) return fail(`This answer is for ${d.cycle_year}, not ${expect.cycleYear}.`);

  if (own(d, "notes") && d.notes !== null && typeof d.notes !== "string") return fail('"notes" must be text.');
  if (own(d, "official_notice_url") && d.official_notice_url !== null && typeof d.official_notice_url !== "string") return fail('"official_notice_url" must be a link or null.');

  const fills: FieldFill[] = [];
  const fieldDefs: Array<readonly [string, string, string, "date" | "count"]> = [
    ...AI_DATE_FIELDS.map(([k, n, l]) => [k, n, l, "date"] as const),
    [AI_POSTS_FIELD[0], AI_POSTS_FIELD[1], AI_POSTS_FIELD[2], "count"] as const,
  ];
  for (const [key, name, label, kind] of fieldDefs) {
    if (!own(d, key) || d[key] === null) continue;
    const f = d[key];
    if (!isObj(f)) return fail(`"${key}" must be an object with value, tentative, source_quote and source_url.`);
    const { value, tentative, source_quote, source_url } = f;
    if (tentative !== undefined && typeof tentative !== "boolean") return fail(`"${key}": "tentative" must be true or false.`);
    if (source_quote !== undefined && source_quote !== null && typeof source_quote !== "string") return fail(`"${key}": "source_quote" must be text.`);
    if (source_url !== undefined && source_url !== null && typeof source_url !== "string") return fail(`"${key}": "source_url" must be a link.`);
    if (value === null || value === undefined) continue;
    let v: string;
    if (kind === "date") {
      if (typeof value !== "string" || !isRealDay(value)) return fail(`"${key}": the date must be a real day written YYYY-MM-DD.`);
      v = value;
    } else {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > POSTS_MAX) return fail(`"${key}": the number of posts must be a whole number, 0 or more.`);
      v = String(value);
    }
    const official = isOfficialUrl(source_url, expect.domains);
    fills.push({
      key,
      name,
      label,
      status: official ? "filled" : "not-official",
      value: official ? v : null,
      tentative: tentative === true,
      quote: typeof source_quote === "string" && source_quote.trim() ? plainText(source_quote, QUOTE_MAX) : null,
      url: official ? (source_url as string) : null,
    });
  }
  const notice = d.official_notice_url;
  if (typeof notice === "string" && notice.trim() !== "") {
    const official = isNoticeUrl(notice) && isOfficialUrl(notice, expect.domains);
    fills.push({ key: "official_notice_url", name: "officialNoticeUrl", label: "Official notice link", status: official ? "filled" : "not-official", value: official ? notice : null, tentative: false, quote: null, url: official ? notice : null });
  }
  const notes = typeof d.notes === "string" && d.notes.trim() ? plainText(d.notes, NOTES_MAX) : null;
  const anyTentativeDate = fills.some((x) => x.status === "filled" && x.tentative && AI_DATE_FIELDS.some(([k]) => k === x.key));
  return { ok: true, fills, notes, anyTentativeDate };
}

/**
 * The prompt's own order chain over the form AS IT IS after filling (input name → YYYY-MM-DD or ""):
 * apply opens ≤ apply closes ≤ exam start ≤ exam end ≤ result; admit card ≤ exam start. Returns, for each FILLED field
 * that breaks it, the plain messages. A flag only warns: the save's own validation (lib/admin/cycle-input.ts) decides.
 */
const CHAIN = ["applicationStartDate", "applicationEndDate", "examWindowStart", "examWindowEnd", "resultDate"] as const;
const LABEL: Record<string, string> = Object.fromEntries(AI_DATE_FIELDS.map(([, n, l]) => [n, l]));
export function orderFlags(values: Record<string, string>, filled: ReadonlySet<string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const day = (n: string) => (isRealDay(values[n] ?? "") ? values[n] : null);
  const add = (n: string, m: string) => {
    if (filled.has(n)) (out[n] ??= []).push(m);
  };
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < CHAIN.length; i++) for (let j = i + 1; j < CHAIN.length; j++) pairs.push([CHAIN[i], CHAIN[j]]);
  pairs.push(["admitCardDate", "examWindowStart"]);
  for (const [a, b] of pairs) {
    const x = day(a), y = day(b);
    if (x && y && x > y) {
      const m = `${LABEL[a]} (${x}) is after ${LABEL[b]} (${y}).`;
      add(a, m);
      add(b, m);
    }
  }
  return out;
}
