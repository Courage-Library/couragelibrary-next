/**
 * EXAM-INTAKE-1 E2: the SUBJECT PASTE (contract 4) — one AI answer per subject of one exam. Pure; safe in client
 * components (the add-a-subject screen counts and checks live; the server checks again before anything is stored).
 *
 *   { "contract_version": 4, "exam": "<exam slug>", "subject": "<the master subject's name>", "based_on": "…",
 *     "topics": [ { "name", "name_hi"?, "aliases"?, "origin"?, "weightage_tier"?, "avg_questions"?, "uncertain"?,
 *                   "uncertain_reason"?, "outline"?, "subtopics"?: [ { the same fields, no "subtopics" } ] } ] }
 *
 * The database (fn_syllabus_exam_intake_create, migration 154) re-checks every rule below and stores the paste with its
 * SUBJECT pre-linked; nothing here decides or creates anything. Limits = the database's: 1000 items (outline lines do
 * not count), 6000 outline lines, 30 lines per outline (each 1–200 characters, no duplicate), 256 KB.
 *
 * No exam data is entered or stored here: the exam, cycle, tier and pattern come from the existing exam setup
 * (exams / exam_cycles / exam_patterns); the paper sent to the draft carries its NAME only (owner decision 2).
 */
import { normalizeTaxonomyName } from "@/lib/taxonomy/normalize";
import { isPlainText, WEIGHTAGE_TIERS } from "@/lib/syllabus/import-contract";
import { INTAKE_ORIGINS, type IntakeItemDraft, type IntakeOrigin } from "@/lib/syllabus/intake-contract";

export const EXAM_INTAKE_CONTRACT = 4;
export const SUBJECT_PASTE_MAX_BYTES = 256 * 1024;
export const SUBJECT_PASTE_MAX_ITEMS = 1000;
export const SUBJECT_PASTE_MAX_OUTLINE_LINES = 6000;
export const OUTLINE_MAX_LINES = 30;
export const OUTLINE_LINE_MAX = 200;
export const NAME_MAX = 200;
export const ALIAS_MAX = 160;
export const ALIASES_MAX = 10;
export const BASED_ON_MAX = 500;
export const REASON_MAX = 500;

const TOP_KEYS = ["contract_version", "exam", "subject", "based_on", "topics"] as const;
const TOPIC_KEYS = ["name", "name_hi", "aliases", "origin", "weightage_tier", "avg_questions", "uncertain", "uncertain_reason", "outline", "subtopics"] as const;
const SUBTOPIC_KEYS = ["name", "name_hi", "aliases", "origin", "weightage_tier", "avg_questions", "uncertain", "uncertain_reason", "outline"] as const;

/** One item ready for the matcher and the database (outline kept beside the item; it is NOT an item). */
export interface SubjectPasteItem extends IntakeItemDraft {
  outline: string[] | null;
}

export interface SubjectPasteError {
  path: string;
  message: string;
}

export interface SubjectPasteMeter {
  bytes: number;
  items: number;
  topics: number;
  subtopics: number;
  outlineLines: number;
  /** the longest single outline and whose it is */
  longestOutline: number;
  longestOutlineName: string | null;
}

export type SubjectPasteCheck =
  | { ok: true; basedOn: string; items: SubjectPasteItem[]; meter: SubjectPasteMeter; payload: Record<string, unknown> }
  | { ok: false; errors: SubjectPasteError[]; meter: SubjectPasteMeter };

export interface SubjectPasteContext {
  examSlug: string;
  subjectName: string;
  /**
   * HINDI-EMPTY-SUBJECT (owner, 2026-12-05): the subject is a Hindi-LANGUAGE subject (isHindiLanguageSubject). Then every
   * pasted topic / subtopic needs a Latin "name" (transliteration, slug-safe) AND a Devanagari "name_hi".
   */
  hindiSubject?: boolean;
}

/** Devanagari letters (U+0900–U+097F). */
const DEVANAGARI = /[\u0900-\u097F]/;
/** The database's slug (fn_syllabus__slugify): lower case, every run of non-[a-z0-9] → "-", trimmed; empty → null. */
export function sqlSlug(name: string): string | null {
  const s = String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s || null;
}

/**
 * HINDI-EMPTY-SUBJECT: the names of ONE pasted item of a Hindi-language subject. "name" = Latin transliteration in
 * plain English letters (ASCII; it becomes the slug); "name_hi" = the Devanagari name. Returns the plain fixes.
 */
export function hindiNameErrors(name: string, nameHi: string | null): { field: "name" | "name_hi"; message: string }[] {
  const out: { field: "name" | "name_hi"; message: string }[] = [];
  if (DEVANAGARI.test(name)) {
    out.push({ field: "name", message: `"${name}" is in Devanagari. In a Hindi subject "name" is the Latin transliteration (for example "Sandhi") and the Devanagari goes in "name_hi" ("संधि").` });
  } else if (!/^[\x20-\x7E]+$/.test(name) || !sqlSlug(name)) {
    out.push({ field: "name", message: `"${name}" must be written in plain English letters (no accents or other scripts), for example "Sandhi", so it gives a usable web address.` });
  }
  if (!nameHi) out.push({ field: "name_hi", message: `"${name}" needs "name_hi": its Devanagari name (for example "संधि").` });
  else if (!DEVANAGARI.test(nameHi)) out.push({ field: "name_hi", message: `"name_hi" of "${name}" must be in Devanagari (for example "संधि").` });
  return out;
}

const EMPTY_METER: SubjectPasteMeter = { bytes: 0, items: 0, topics: 0, subtopics: 0, outlineLines: 0, longestOutline: 0, longestOutlineName: null };
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * Checks one parsed subject paste against the exam and subject the screen was opened for. Errors carry a plain fix
 * ("Make Physics a topic with its own subtopics, then paste again"), at most 100.
 */
export function checkSubjectPaste(input: unknown, ctx: SubjectPasteContext): SubjectPasteCheck {
  const errors: SubjectPasteError[] = [];
  const err = (path: string, message: string) => {
    if (errors.length < 100) errors.push({ path, message });
  };
  const meter: SubjectPasteMeter = { ...EMPTY_METER };
  if (!isObj(input)) return { ok: false, errors: [{ path: "", message: "The answer must be one JSON object. Copy the prompt again and paste the whole answer." }], meter };
  meter.bytes = utf8Bytes(JSON.stringify(input));
  if (meter.bytes > SUBJECT_PASTE_MAX_BYTES) err("", `The answer is ${Math.ceil(meter.bytes / 1024)} KB; at most 256 KB per subject.`);
  for (const k of Object.keys(input)) if (!(TOP_KEYS as readonly string[]).includes(k)) err(k, `Unknown field "${k}". Allowed: ${TOP_KEYS.join(", ")}.`);
  if (input.contract_version !== EXAM_INTAKE_CONTRACT) err("contract_version", "This is not a subject answer (contract_version must be 4). Copy this page's prompt again.");
  if (input.exam !== ctx.examSlug) err("exam", `This answer is for "${String(input.exam ?? "no exam")}", but this page adds a subject to ${ctx.examSlug}.`);
  if (typeof input.subject !== "string" || normalizeTaxonomyName(input.subject) !== normalizeTaxonomyName(ctx.subjectName)) {
    err("subject", `This answer is for "${String(input.subject ?? "no subject")}", but this page adds ${ctx.subjectName}. Paste the answer for ${ctx.subjectName}.`);
  }
  const basedOn = text(input.based_on, "based_on", BASED_ON_MAX, true, err) ?? "";
  if (!Array.isArray(input.topics) || input.topics.length === 0) {
    err("topics", '"topics" must list at least one topic.');
    return { ok: false, errors, meter };
  }

  const items: SubjectPasteItem[] = [];
  const topicNames = new Set<string>();
  // HINDI-EMPTY-SUBJECT: in a Hindi subject, names checked per item and siblings must not share a slug
  const hindi = (it: SubjectPasteItem, p: string, slugs: Map<string, string>, under: string) => {
    if (!ctx.hindiSubject) return;
    for (const e of hindiNameErrors(it.name, it.name_hi)) err(`${p}.${e.field}`, e.message);
    const sl = sqlSlug(it.name);
    if (!sl) return;
    const prev = slugs.get(sl);
    if (prev !== undefined && normalizeTaxonomyName(prev) !== normalizeTaxonomyName(it.name)) {
      err(`${p}.name`, `"${it.name}" and "${prev}" ${under} are too similar (same web address "${sl}"). Merge them or give one a clearly different name.`);
    }
    if (prev === undefined) slugs.set(sl, it.name);
  };
  const topicSlugs = new Map<string, string>();
  input.topics.forEach((t, ti) => {
    const tp = `topics[${ti}]`;
    if (!isObj(t)) return err(tp, "Each topic must be an object with a name.");
    for (const k of Object.keys(t)) if (!(TOPIC_KEYS as readonly string[]).includes(k)) err(`${tp}.${k}`, unknownField(k));
    const topic = item(t, tp, `t${ti + 1}`, null, "TOPIC", ti, err);
    if (!topic) return;
    const tn = normalizeTaxonomyName(topic.name);
    if (topicNames.has(tn)) err(`${tp}.name`, `"${topic.name}" appears twice in this subject. Keep one.`);
    topicNames.add(tn);
    hindi(topic, tp, topicSlugs, "in this subject");
    meter.topics++;
    items.push(topic);
    count(topic, meter);
    if (topic.outline && topic.outline.length > OUTLINE_MAX_LINES) {
      err(`${tp}.outline`, `"${topic.name}" has ${topic.outline.length} outline lines (at most ${OUTLINE_MAX_LINES}). Split ${topic.name} into subtopics and move the lines into their outlines, then paste again.`);
    }
    if (t.subtopics !== undefined && t.subtopics !== null && !Array.isArray(t.subtopics)) err(`${tp}.subtopics`, '"subtopics" must be a list.');
    const subNames = new Set<string>();
    const subSlugs = new Map<string, string>();
    (Array.isArray(t.subtopics) ? t.subtopics : []).forEach((s, si) => {
      const sp = `${tp}.subtopics[${si}]`;
      if (!isObj(s)) return err(sp, "Each subtopic must be an object with a name.");
      for (const k of Object.keys(s)) if (!(SUBTOPIC_KEYS as readonly string[]).includes(k)) err(`${sp}.${k}`, unknownField(k));
      const sub = item(s, sp, `t${ti + 1}.${si + 1}`, `t${ti + 1}`, "SUBTOPIC", si, err);
      if (!sub) return;
      const sn = normalizeTaxonomyName(sub.name);
      if (subNames.has(sn)) err(`${sp}.name`, `"${sub.name}" appears twice under ${topic.name}. Keep one.`);
      subNames.add(sn);
      hindi(sub, sp, subSlugs, `under ${topic.name}`);
      meter.subtopics++;
      items.push(sub);
      count(sub, meter);
      if (sub.outline && sub.outline.length > OUTLINE_MAX_LINES) {
        err(`${sp}.outline`, `"${sub.name}" has ${sub.outline.length} outline lines (at most ${OUTLINE_MAX_LINES}). Make ${sub.name} a topic with its own subtopics (or split it into two subtopics), then paste again.`);
      }
    });
  });
  meter.items = items.length;
  if (meter.items > SUBJECT_PASTE_MAX_ITEMS) err("topics", `${meter.items} topics and subtopics; at most ${SUBJECT_PASTE_MAX_ITEMS} per subject.`);
  if (meter.outlineLines > SUBJECT_PASTE_MAX_OUTLINE_LINES) err("topics", `${meter.outlineLines} outline lines; at most ${SUBJECT_PASTE_MAX_OUTLINE_LINES} per subject.`);
  if (errors.length) return { ok: false, errors, meter };
  return { ok: true, basedOn, items, meter, payload: input };
}

function unknownField(k: string): string {
  if (k === "concepts") return '"concepts" is not allowed: put the concepts in the subtopic\'s "outline" (one line each).';
  if (k === "subtopics") return "A subtopic cannot have its own subtopics: make it a topic, or put the parts in its outline.";
  return `Unknown field "${k}".`;
}

function count(i: SubjectPasteItem, m: SubjectPasteMeter) {
  const n = i.outline?.length ?? 0;
  m.outlineLines += n;
  if (n > m.longestOutline) {
    m.longestOutline = n;
    m.longestOutlineName = i.name;
  }
}

function text(v: unknown, path: string, max: number, required: boolean, err: (p: string, m: string) => void): string | null {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (required) err(path, `"${path.split(".").pop()}" is required.`);
    return null;
  }
  if (typeof v !== "string") {
    err(path, "Must be text.");
    return null;
  }
  const t = v.trim();
  if (t.length > max) err(path, `At most ${max} characters (it has ${t.length}).`);
  if (!isPlainText(t) || /[\n\r\t]/.test(t)) err(path, "Plain text on one line only (no markup, links or control characters).");
  return t;
}

function item(
  o: Record<string, unknown>,
  path: string,
  key: string,
  parentKey: string | null,
  level: "TOPIC" | "SUBTOPIC",
  position: number,
  err: (p: string, m: string) => void,
): SubjectPasteItem | null {
  const name = text(o.name, `${path}.name`, NAME_MAX, true, err);
  if (!name) return null;
  const nameHi = text(o.name_hi, `${path}.name_hi`, NAME_MAX, false, err);
  const aliases: string[] = [];
  if (o.aliases !== undefined && o.aliases !== null) {
    if (!Array.isArray(o.aliases)) err(`${path}.aliases`, '"aliases" must be a list of names.');
    else {
      if (o.aliases.length > ALIASES_MAX) err(`${path}.aliases`, `At most ${ALIASES_MAX} aliases.`);
      o.aliases.forEach((a, i) => {
        const t = text(a, `${path}.aliases[${i}]`, ALIAS_MAX, true, err);
        if (t) aliases.push(t);
      });
    }
  }
  let origin: IntakeOrigin | null = null;
  if (o.origin !== undefined && o.origin !== null) {
    if ((INTAKE_ORIGINS as readonly string[]).includes(o.origin as string)) origin = o.origin as IntakeOrigin;
    else err(`${path}.origin`, `One of ${INTAKE_ORIGINS.join(", ")}.`);
  }
  let weightage: IntakeItemDraft["weightage_tier"] = null;
  if (o.weightage_tier !== undefined && o.weightage_tier !== null) {
    if ((WEIGHTAGE_TIERS as readonly string[]).includes(o.weightage_tier as string)) weightage = o.weightage_tier as IntakeItemDraft["weightage_tier"];
    else err(`${path}.weightage_tier`, `One of ${WEIGHTAGE_TIERS.join(", ")}.`);
  }
  let avg: number | null = null;
  if (o.avg_questions !== undefined && o.avg_questions !== null) {
    if (typeof o.avg_questions === "number" && Number.isFinite(o.avg_questions) && o.avg_questions >= 0 && o.avg_questions <= 1000) avg = Math.round(o.avg_questions * 100) / 100;
    else err(`${path}.avg_questions`, "A number of questions from 0 to 1000.");
  }
  const uncertain = o.uncertain === true;
  if (o.uncertain !== undefined && typeof o.uncertain !== "boolean") err(`${path}.uncertain`, "true or false.");
  const reason = text(o.uncertain_reason, `${path}.uncertain_reason`, REASON_MAX, uncertain, err);
  let outline: string[] | null = null;
  if (o.outline !== undefined && o.outline !== null) {
    if (!Array.isArray(o.outline)) err(`${path}.outline`, '"outline" must be a list of short lines.');
    else if (o.outline.length) {
      const seen = new Set<string>();
      outline = [];
      o.outline.forEach((l, i) => {
        if (typeof l !== "string" || l.trim() === "") return err(`${path}.outline[${i}]`, "Each outline line is non-empty text.");
        const t = l.trim();
        if (t.length > OUTLINE_LINE_MAX) err(`${path}.outline[${i}]`, `At most ${OUTLINE_LINE_MAX} characters per outline line.`);
        if (!isPlainText(t) || /[\n\r\t]/.test(t)) err(`${path}.outline[${i}]`, "Plain text on one line only.");
        if (seen.has(t.toLowerCase())) err(`${path}.outline[${i}]`, `"${t}" appears twice in the outline of ${name}.`);
        seen.add(t.toLowerCase());
        (outline as string[]).push(t);
      });
    }
  }
  return {
    key,
    parent_key: parentKey,
    level,
    position,
    name,
    name_hi: nameHi,
    aliases,
    marks: null,
    questions: null,
    weightage_tier: weightage,
    uncertain,
    uncertain_reason: uncertain ? reason : null,
    extra_headings: [],
    origin,
    avg_questions: avg,
    duration_minutes: null,
    negative_marking: null,
    sectional: null,
    outline,
  };
}

/**
 * The version's tier slug from the pattern's tier name (exam_patterns.tier_name, free text): the bracketed part is
 * dropped, then lower-case words joined by "-": "Tier 1 (CBE)" → "tier-1"; "Single stage" → "single-stage". Empty → null.
 */
export function tierSlugOf(tierName: string | null | undefined): string | null {
  const base = String(tierName ?? "").replace(/\([^)]*\)/g, " ");
  const slug = base
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || null;
}

/** A Hindi-LANGUAGE subject (owner decision 4; TAXONOMY-HINDI-1 creates it): its name or slug is "hindi" / "general hindi" … */
export function isHindiLanguageSubject(s: { name: string; slug: string | null }): boolean {
  return /(^|-)hindi(-|$)/.test(String(s.slug ?? "")) || /(^|\s)hindi(\s|$)/i.test(s.name);
}

/**
 * Owner decision 4: a Hindi-language subject is blocked ("Needs Hindi names first", paste disabled) while one of its
 * EXISTING master topics has no Hindi name. HINDI-EMPTY-SUBJECT (owner, 2026-12-05): an EMPTY Hindi subject is open —
 * the requirement moved into the paste check (checkSubjectPaste with hindiSubject: every pasted topic / subtopic needs a
 * Latin "name" and a Devanagari "name_hi"). Other subjects are never blocked by Hindi names.
 */
export function needsHindiNames(s: { name: string; slug: string | null }, topics: { nameHi: string | null }[]): boolean {
  if (!isHindiLanguageSubject(s)) return false;
  return topics.some((t) => !t.nameHi || !t.nameHi.trim());
}

export interface SubjectPromptInput {
  examTitle: string;
  examSlug: string;
  cycleYear: number | null;
  tierLabel: string | null;
  subjectName: string;
  /** the subject's section in the existing pattern (read-only), if known */
  sectionQuestions: number | null;
  /** the master tree under this subject today: topic → its subtopic names */
  preferred: { topic: string; subtopics: string[] }[];
  /** HINDI-EMPTY-SUBJECT: a Hindi-language subject (isHindiLanguageSubject) → the HINDI SUBJECT NAMES rules */
  hindiSubject?: boolean;
}

/** HINDI-EMPTY-SUBJECT: the prompt block for a Hindi-language subject (the paste check enforces every line). */
export const HINDI_PROMPT_BLOCK = `HINDI SUBJECT NAMES (required — an answer that breaks these is refused)
- Every topic AND every subtopic has BOTH names:
  "name": the Latin transliteration in plain English letters only (no Devanagari, no accents), for example "Sandhi";
  "name_hi": the standard Devanagari name, for example "संधि".
  Example: { "name": "Sandhi", "name_hi": "संधि" }
- Never put Devanagari in "name", and never leave out "name_hi".
- Sibling names must be clearly different: never two near-identical names such as "Kaal & Kriya" and "Kaal Kriya"
  (they get the same web address and are refused). Merge them into one item instead.`;

/** The prompt for ONE subject of ONE exam (copied into an AI assistant; its answer is pasted back on this screen). */
export function buildSubjectPrompt(i: SubjectPromptInput): string {
  const when = [i.cycleYear ? `the ${i.cycleYear} cycle` : null, i.tierLabel].filter(Boolean).join(", ");
  const names = i.preferred.length
    ? i.preferred.map((p) => (p.subtopics.length ? `${p.topic}: ${p.subtopics.join("; ")}` : p.topic)).join("\n")
    : "(none yet: this subject is new in the master tree)";
  const hindiBlock = i.hindiSubject ? `\n\n${HINDI_PROMPT_BLOCK}` : "";
  return `You are an expert on Indian government competitive exams and a senior syllabus designer for a coaching platform.

TASK: List the COMPLETE, CURRENT syllabus of ONE subject — "${i.subjectName}" — for the exam "${i.examTitle}"${when ? ` (${when})` : ""},
as a teaching tree: topic → subtopic, each with a short lesson outline. Only this subject; nothing from other subjects
or other exams.${i.sectionQuestions ? ` In the exam pattern this subject has ${i.sectionQuestions} questions.` : ""}

HOW TO BUILD IT
1. Start from the latest official syllabus you know; add every topic actually asked in the last 5–10 years of previous
   papers. Say what it is based on in "based_on".
2. Broad areas (for example Physics, Chemistry, Biology, Indian History periods) are TOPICS with their own subtopics,
   never one subtopic.
3. Every topic gets subtopics unless it is truly atomic. Give each subtopic (or an atomic topic) an "outline": the
   ordered concepts its lesson must cover, at most 30 short lines (each at most 200 characters, no duplicates).
   Do NOT create "concepts" objects.
4. Names: reuse the EXACT names from "NAMES ALREADY IN THE MASTER TREE" below whenever your item is the same thing,
   including "&" and capitalisation. Otherwise use the standard name used in Indian exam preparation, singular, Title
   Case, no numbering. Put other common names in "aliases"; add "name_hi" with the standard Hindi name.
5. Mark "origin": "OFFICIAL" (named in the official syllabus) · "PYQ_TREND" (regularly asked, not named) · "EXPANDED"
   (a teaching breakdown). Add "weightage_tier" (HIGH_YIELD · CORE · MODERATE · LOW · OPTIONAL) and "avg_questions"
   per topic when you can estimate them.
6. Accuracy: if you are not sure an item belongs, set "uncertain": true with a short "uncertain_reason".
7. Plain text only in values (no HTML, Markdown, links, emojis).${hindiBlock}

OUTPUT: ONE strict JSON object, nothing else — no prose, no code fences. Exactly this shape (subject answer, contract 4):
{
  "contract_version": 4,
  "exam": "${i.examSlug}",
  "subject": ${JSON.stringify(i.subjectName)},
  "based_on": "e.g. ${i.examTitle} official notification + previous papers 2016–2025",
  "topics": [
    {
      "name": "Percentage", "name_hi": "प्रतिशत", "aliases": [], "origin": "OFFICIAL",
      "weightage_tier": "HIGH_YIELD", "avg_questions": 2,
      "subtopics": [
        { "name": "Successive Percentage Change", "origin": "PYQ_TREND",
          "outline": ["Net change of two changes", "Three successive changes"] }
      ]
    }
  ]
}

NAMES ALREADY IN THE MASTER TREE for ${i.subjectName} (topic: subtopics):
${names}`;
}
