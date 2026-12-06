/**
 * PATTERN-INTAKE-1 P1 (owner GO 2026-12-05): the PATTERN paste ("Pattern from AI") — contract + checker. Pure; safe in
 * client components (the review screen checks live; the server checks again, and fn_exam_pattern_intake_create, migration
 * 157, checks EVERYTHING a third time before it writes). The AI is untrusted: every number is shown to the owner, nothing
 * is entered twice (the exam and cycle come from the screen, never from the paste).
 *
 *   { "contract": "pattern-intake", "contract_version": 1, "exam": "<exam slug>", "cycle_year": 2026,
 *     "source": { "notification": "…", "date"?: "YYYY-MM-DD", "url"?: "https://…" },
 *     "stages": [ { "tier", "name"?, "questions", "marks", "duration_minutes",
 *                   "negative_marking": { "type": "none" | "fixed" | "fractional", "value" },
 *                   "uncertain"?, "uncertain_reason"?,
 *                   "sections": [ { "subject" (an EXISTING master SUBJECT name), "name"? (the OFFICIAL section name
 *                                   students see, e.g. "Elementary Mathematics" → master "Quantitative Aptitude"), "questions",
 *                                   "marks_per_question", "negative_mark", "duration_minutes"?, "choice_group"?,
 *                                   "uncertain"?, "uncertain_reason"? } ] } ],
 *     "selection_process"?: [ { "stage", "name", "nature", "paper"?, "details"?, "uncertain"?, "uncertain_reason"? } ] }
 *
 * Rules (= the SQL function): a stage's questions and marks = its sections, counting ONE section per "choose one"
 * group (sections sharing a choice_group are alternatives: e.g. English OR Hindi); a group has ≥ 2 sections of the same
 * size, marks and negative mark; every subject exists in the master (unknown → refused with the fix); a non-written stage
 * (PET / PST / medical / DV / interview …) is never a section; a tier the cycle already has is refused (edit it by hand).
 */
import { normalizeTaxonomyName } from "@/lib/taxonomy/normalize";
import { topicSimilarity } from "@/lib/syllabus/topic-suggest";
import { NON_WRITTEN_PAPER_RE, SELECTION_NATURES, SELECTION_STAGE_KINDS, SELECTION_STAGES_MAX } from "@/lib/syllabus/exam-map-contract";

export const PATTERN_INTAKE_CONTRACT = "pattern-intake";
export const PATTERN_INTAKE_VERSION = 1;
export const PATTERN_PASTE_MAX_BYTES = 64 * 1024;
export const STAGES_MAX = 5;
export const SECTIONS_MAX = 20;
export const NEGATIVE_TYPES = ["none", "fixed", "fractional"] as const;
export const CHOICE_GROUP_RE = /^[a-z][a-z0-9_]{0,39}$/;

const TOP_KEYS = ["contract", "contract_version", "exam", "cycle_year", "source", "stages", "selection_process"] as const;
const SOURCE_KEYS = ["notification", "date", "url"] as const;
const STAGE_KEYS = ["tier", "name", "questions", "marks", "duration_minutes", "negative_marking", "uncertain", "uncertain_reason", "sections"] as const;
const SECTION_KEYS = ["subject", "name", "questions", "marks_per_question", "negative_mark", "duration_minutes", "choice_group", "uncertain", "uncertain_reason"] as const;
const SEL_KEYS = ["stage", "name", "nature", "paper", "details", "uncertain", "uncertain_reason"] as const;

export type NegativeType = (typeof NEGATIVE_TYPES)[number];

export interface PatternSubject {
  id: string;
  name: string;
  aliases?: string[];
}

export interface PatternIntakeContext {
  examSlug: string;
  cycleYear: number;
  /** the ACTIVE master SUBJECT nodes (name + aliases) */
  subjects: PatternSubject[];
  /** tier names the chosen cycle already has */
  existingTiers: string[];
}

export interface PatternIssue {
  path: string;
  message: string;
  /** PATTERN-INTAKE-SUBJECT-MATCH: an unknown subject — the review offers "link to a master subject" (the pasted name
   *  is kept as the official section name). stage / section are the paste's array indexes. */
  fix?: { kind: "LINK_SUBJECT"; stage: number; section: number; pasted: string; suggestions: string[] };
}

/** "Did you mean…?" — up to 3 master subjects close to a pasted name (name or alias, trigram similarity ≥ 0.45). */
export function suggestSubjects(subjects: PatternSubject[], pasted: string, limit = 3): string[] {
  const scored = subjects
    .map((s) => ({ name: s.name, score: Math.max(topicSimilarity(pasted, s.name), ...(s.aliases || []).map((a) => topicSimilarity(pasted, a))) }))
    .filter((x) => x.score >= 0.45)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, limit).map((x) => x.name);
}

export interface CheckedSection {
  subjectId: string;
  subjectName: string;
  name: string;
  questions: number;
  marksPerQuestion: number;
  negativeMark: number;
  durationMinutes: number | null;
  choiceGroup: string | null;
  uncertain: boolean;
  uncertainReason: string | null;
}

export interface CheckedStage {
  tier: string;
  name: string;
  questions: number;
  marks: number;
  durationMinutes: number;
  negativeType: NegativeType;
  negativeValue: number;
  uncertain: boolean;
  uncertainReason: string | null;
  sections: CheckedSection[];
  /** the sums the owner sees (one section per choice group) */
  counted: { questions: number; marks: number };
}

export interface CheckedSelectionStage {
  stage: string;
  name: string;
  nature: string;
  paper: string | null;
  details: Record<string, string | number | boolean>;
  uncertain: boolean;
  uncertain_reason: string | null;
}

export interface CheckedPattern {
  source: { notification: string; date: string | null; url: string | null };
  stages: CheckedStage[];
  selection: CheckedSelectionStage[] | null;
  /** every value the AI marked uncertain (highlighted on the review screen) */
  uncertain: { path: string; reason: string | null }[];
}

export type PatternCheck = { ok: true; value: CheckedPattern; payload: Record<string, unknown> } | { ok: false; errors: PatternIssue[] };

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const plain = (s: string) => !/[<>]|https?:\/\/|[\u0000-\u001f\u007f]/.test(s);
const round2 = (n: number) => Math.round(n * 100) / 100;
const hasMax2Decimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9;

/** The master SUBJECT a pasted name means: exact name or alias after the taxonomy normalisation (Devanagari kept). */
export function findSubject(subjects: PatternSubject[], name: string): PatternSubject | null {
  const n = normalizeTaxonomyName(name);
  if (!n) return null;
  return subjects.find((s) => normalizeTaxonomyName(s.name) === n || (s.aliases || []).some((a) => normalizeTaxonomyName(a) === n)) ?? null;
}

/** The sums of one stage: every section outside a group + ONE section per choice group. */
export function countedTotals(sections: { questions: number; marksPerQuestion: number; choiceGroup: string | null }[]): { questions: number; marks: number } {
  const seen = new Set<string>();
  let q = 0;
  let m = 0;
  for (const s of sections) {
    if (s.choiceGroup) {
      if (seen.has(s.choiceGroup)) continue;
      seen.add(s.choiceGroup);
    }
    q += s.questions;
    m += s.questions * s.marksPerQuestion;
  }
  return { questions: q, marks: round2(m) };
}

export function checkPatternPaste(input: unknown, ctx: PatternIntakeContext): PatternCheck {
  const errors: PatternIssue[] = [];
  const err = (path: string, message: string, fix?: PatternIssue["fix"]) => {
    if (errors.length < 100) errors.push(fix ? { path, message, fix } : { path, message });
  };
  const keys = (o: Record<string, unknown>, allowed: readonly string[], path: string) => {
    for (const k of Object.keys(o)) if (!allowed.includes(k)) err(path ? `${path}.${k}` : k, `Unknown field "${k}". Allowed: ${allowed.join(", ")}.`);
  };
  const text = (v: unknown, path: string, min: number, max: number, required = true): string | null => {
    if (v === undefined || v === null || (typeof v === "string" && !v.trim())) {
      if (required) err(path, "Required.");
      return null;
    }
    if (typeof v !== "string") return err(path, "Must be text."), null;
    const t = v.trim();
    if (t.length < min || t.length > max) err(path, `${min}–${max} characters.`);
    else if (!plain(t)) err(path, "Plain text only (no markup or links).");
    return t;
  };
  const num = (v: unknown, path: string, opts: { min: number; max: number; integer?: boolean; minExclusive?: boolean; decimals2?: boolean }): number | null => {
    if (typeof v !== "number" || !Number.isFinite(v)) return err(path, "Must be a number."), null;
    const low = opts.minExclusive ? v <= opts.min : v < opts.min;
    if (low || v > opts.max) return err(path, `${opts.minExclusive ? "Above" : "From"} ${opts.min} to ${opts.max}.`), null;
    if (opts.integer && !Number.isInteger(v)) return err(path, "A whole number."), null;
    if (opts.decimals2 && !hasMax2Decimals(v)) return err(path, "At most 2 decimals."), null;
    return v;
  };
  const uncertainOf = (o: Record<string, unknown>, path: string, list: CheckedPattern["uncertain"]) => {
    if (o.uncertain !== undefined && typeof o.uncertain !== "boolean") err(`${path}.uncertain`, "true or false.");
    const u = o.uncertain === true;
    const reason = text(o.uncertain_reason, `${path}.uncertain_reason`, 1, 500, false);
    if (reason && !u) err(`${path}.uncertain_reason`, 'Give a reason only with "uncertain": true.');
    if (u) list.push({ path, reason });
    return { uncertain: u, reason };
  };

  if (!isObj(input)) return { ok: false, errors: [{ path: "", message: "The answer must be one JSON object. Copy the prompt again and paste the whole answer." }] };
  if (new TextEncoder().encode(JSON.stringify(input)).length > PATTERN_PASTE_MAX_BYTES) err("", "The answer is larger than 64 KB.");
  keys(input, TOP_KEYS, "");
  if (input.contract !== PATTERN_INTAKE_CONTRACT || input.contract_version !== PATTERN_INTAKE_VERSION) err("contract", `This is not a pattern answer ("contract": "${PATTERN_INTAKE_CONTRACT}", "contract_version": ${PATTERN_INTAKE_VERSION}). Copy this page's prompt again.`);
  if (input.exam !== ctx.examSlug) err("exam", `This answer is for "${String(input.exam ?? "no exam")}", but this page sets up ${ctx.examSlug}.`);
  if (input.cycle_year !== ctx.cycleYear) err("cycle_year", `This answer is for ${String(input.cycle_year ?? "no year")}, but the chosen cycle is ${ctx.cycleYear}.`);

  const uncertain: CheckedPattern["uncertain"] = [];
  let source: CheckedPattern["source"] = { notification: "", date: null, url: null };
  if (!isObj(input.source)) err("source", 'The source is required: { "notification": "…", "date": "YYYY-MM-DD", "url": "https://…" }.');
  else {
    keys(input.source, SOURCE_KEYS, "source");
    const notification = text(input.source.notification, "source.notification", 2, 300) ?? "";
    let date: string | null = null;
    if (input.source.date !== undefined && input.source.date !== null && input.source.date !== "") {
      if (typeof input.source.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.source.date) || Number.isNaN(Date.parse(`${input.source.date}T00:00:00Z`))) err("source.date", "A date as YYYY-MM-DD.");
      else date = input.source.date;
    }
    let url: string | null = null;
    if (input.source.url !== undefined && input.source.url !== null && input.source.url !== "") {
      if (typeof input.source.url !== "string" || !/^https:\/\/[^\s<>"]+$/.test(input.source.url) || input.source.url.length > 500) err("source.url", "An https:// link (at most 500 characters).");
      else url = input.source.url;
    }
    source = { notification, date, url };
  }

  const stages: CheckedStage[] = [];
  if (!Array.isArray(input.stages) || input.stages.length < 1 || input.stages.length > STAGES_MAX) err("stages", `"stages" lists 1–${STAGES_MAX} written stages (tiers).`);
  const tiersSeen = new Set<string>();
  const existing = new Set(ctx.existingTiers.map((t) => t.trim().toLowerCase()));
  (Array.isArray(input.stages) ? input.stages : []).forEach((st, si) => {
    const sp = `stages[${si}]`;
    if (!isObj(st)) return err(sp, "Each stage is an object.");
    keys(st, STAGE_KEYS, sp);
    const tier = text(st.tier, `${sp}.tier`, 1, 80);
    if (tier) {
      if (tiersSeen.has(tier.toLowerCase())) err(`${sp}.tier`, `"${tier}" appears twice. Keep one.`);
      tiersSeen.add(tier.toLowerCase());
      if (existing.has(tier.toLowerCase())) err(`${sp}.tier`, `The chosen cycle already has a pattern for "${tier}". Edit it in Mock Tests › Patterns, or leave it out of the answer.`);
      if (NON_WRITTEN_PAPER_RE.test(tier)) err(`${sp}.tier`, `"${tier}" is not a written stage: list it under "selection_process".`);
    }
    const name = st.name === undefined || st.name === null ? tier : text(st.name, `${sp}.name`, 1, 120);
    const q = num(st.questions, `${sp}.questions`, { min: 1, max: 500, integer: true });
    const marks = num(st.marks, `${sp}.marks`, { min: 0, max: 2000, minExclusive: true, decimals2: true });
    const dur = num(st.duration_minutes, `${sp}.duration_minutes`, { min: 1, max: 600, integer: true });
    let negType: NegativeType | null = null;
    let negValue: number | null = null;
    if (!isObj(st.negative_marking)) err(`${sp}.negative_marking`, '{ "type": "none" | "fixed" | "fractional", "value": number } is required.');
    else {
      keys(st.negative_marking, ["type", "value"], `${sp}.negative_marking`);
      negType = (NEGATIVE_TYPES as readonly string[]).includes(st.negative_marking.type as string) ? (st.negative_marking.type as NegativeType) : (err(`${sp}.negative_marking.type`, '"none", "fixed" or "fractional".'), null);
      negValue = num(st.negative_marking.value, `${sp}.negative_marking.value`, { min: 0, max: 10, decimals2: true });
      if (negType === "none" && negValue !== null && negValue !== 0) err(`${sp}.negative_marking.value`, 'No negative marking: the value is 0.');
      if (negType && negType !== "none" && negValue === 0) err(`${sp}.negative_marking.value`, `"${negType}" negative marking needs a value above 0 (or type "none").`);
    }
    const su = uncertainOf(st, sp, uncertain);

    const sections: CheckedSection[] = [];
    if (!Array.isArray(st.sections) || st.sections.length < 1 || st.sections.length > SECTIONS_MAX) err(`${sp}.sections`, `1–${SECTIONS_MAX} sections per stage.`);
    const subjSeen = new Set<string>();
    const namesSeen = new Set<string>();
    (Array.isArray(st.sections) ? st.sections : []).forEach((sec, ci) => {
      const cp = `${sp}.sections[${ci}]`;
      if (!isObj(sec)) return err(cp, "Each section is an object.");
      keys(sec, SECTION_KEYS, cp);
      const subjName = text(sec.subject, `${cp}.subject`, 1, 200);
      let subj: PatternSubject | null = null;
      if (subjName) {
        subj = findSubject(ctx.subjects, subjName);
        if (!subj) {
          if (NON_WRITTEN_PAPER_RE.test(subjName)) err(`${cp}.subject`, `"${subjName}" is a selection stage, not a written section: list it under "selection_process".`);
          else {
            const near = suggestSubjects(ctx.subjects, subjName);
            const hint = near.length ? ` Did you mean ${near.map((n) => `"${n}"`).join(" or ")}?` : "";
            err(
              `${cp}.subject`,
              `"${subjName}" is not in the master tree.${hint} Link it to the master subject it belongs to (its official name is kept for students), or create it in Master tree first, then check again.`,
              { kind: "LINK_SUBJECT", stage: si, section: ci, pasted: subjName, suggestions: near },
            );
          }
        } else if (subjSeen.has(subj.id)) err(`${cp}.subject`, `${subj.name} appears twice in this stage. Keep one.`);
        if (subj) subjSeen.add(subj.id);
      }
      const secName = sec.name === undefined || sec.name === null ? (subj?.name ?? subjName) : text(sec.name, `${cp}.name`, 1, 120);
      if (secName) {
        if (namesSeen.has(secName.toLowerCase())) err(`${cp}.name`, `Section "${secName}" appears twice in this stage.`);
        namesSeen.add(secName.toLowerCase());
      }
      const sq = num(sec.questions, `${cp}.questions`, { min: 1, max: 500, integer: true });
      const mpq = num(sec.marks_per_question, `${cp}.marks_per_question`, { min: 0, max: 10, minExclusive: true, decimals2: true });
      const sneg = num(sec.negative_mark, `${cp}.negative_mark`, { min: 0, max: 10, decimals2: true });
      if (sneg !== null && mpq !== null && sneg > mpq) err(`${cp}.negative_mark`, "The negative mark cannot be more than the marks per question.");
      if (negType === "none" && sneg) err(`${cp}.negative_mark`, "The stage has no negative marking, so this section's negative mark is 0.");
      let sdur: number | null = null;
      if (sec.duration_minutes !== undefined && sec.duration_minutes !== null) {
        sdur = num(sec.duration_minutes, `${cp}.duration_minutes`, { min: 1, max: 600, integer: true });
        if (sdur !== null && dur !== null && sdur > dur) err(`${cp}.duration_minutes`, "A section's time cannot be longer than the stage.");
      }
      let group: string | null = null;
      if (sec.choice_group !== undefined && sec.choice_group !== null && sec.choice_group !== "") {
        if (typeof sec.choice_group !== "string" || !CHOICE_GROUP_RE.test(sec.choice_group)) err(`${cp}.choice_group`, 'A short lower-case key such as "language" (a–z, 0–9, _).');
        else group = sec.choice_group;
      }
      const cu = uncertainOf(sec, cp, uncertain);
      if (subj && secName && sq !== null && mpq !== null && sneg !== null) {
        sections.push({ subjectId: subj.id, subjectName: subj.name, name: secName, questions: sq, marksPerQuestion: mpq, negativeMark: sneg, durationMinutes: sdur, choiceGroup: group, uncertain: cu.uncertain, uncertainReason: cu.reason });
      }
    });

    // "choose one" groups: ≥ 2 sections, same questions / marks / negative mark
    const groups = new Map<string, CheckedSection[]>();
    for (const s of sections) if (s.choiceGroup) groups.set(s.choiceGroup, [...(groups.get(s.choiceGroup) || []), s]);
    for (const [g, list] of groups) {
      if (list.length < 2) err(`${sp}.sections`, `The choice group "${g}" has one section: a "choose one" group needs at least two (e.g. English OR Hindi). Remove "choice_group" or add the alternative.`);
      else if (new Set(list.map((s) => `${s.questions}|${s.marksPerQuestion}|${s.negativeMark}`)).size > 1) err(`${sp}.sections`, `The sections of choice group "${g}" (${list.map((s) => s.name).join(" / ")}) must have the same questions, marks per question and negative mark.`);
    }
    const counted = countedTotals(sections);
    const allSections = Array.isArray(st.sections) && sections.length === st.sections.length;
    if (allSections && q !== null && counted.questions !== q) err(`${sp}.questions`, `The sections give ${counted.questions} questions (one per choice group), but the stage says ${q}.`);
    if (allSections && marks !== null && Math.abs(counted.marks - marks) > 0.005) err(`${sp}.marks`, `The sections give ${counted.marks} marks (one per choice group), but the stage says ${marks}.`);
    if (tier && name && q !== null && marks !== null && dur !== null && negType && negValue !== null) {
      stages.push({ tier, name, questions: q, marks, durationMinutes: dur, negativeType: negType, negativeValue: negValue, uncertain: su.uncertain, uncertainReason: su.reason, sections, counted });
    }
  });

  let selection: CheckedSelectionStage[] | null = null;
  if (input.selection_process !== undefined && input.selection_process !== null) {
    if (!Array.isArray(input.selection_process) || input.selection_process.length < 1 || input.selection_process.length > SELECTION_STAGES_MAX) err("selection_process", `1–${SELECTION_STAGES_MAX} stages, in order (or leave it out).`);
    else {
      selection = [];
      input.selection_process.forEach((st, i) => {
        const p = `selection_process[${i}]`;
        if (!isObj(st)) return err(p, "Each stage is an object.");
        keys(st, SEL_KEYS, p);
        const kind = (SELECTION_STAGE_KINDS as readonly string[]).includes(st.stage as string) ? (st.stage as string) : (err(`${p}.stage`, `One of ${SELECTION_STAGE_KINDS.join(", ")}.`), null);
        const name = text(st.name, `${p}.name`, 2, 120);
        const nature = (SELECTION_NATURES as readonly string[]).includes(st.nature as string) ? (st.nature as string) : (err(`${p}.nature`, '"QUALIFYING" or "MERIT".'), null);
        const paper = st.paper === undefined || st.paper === null ? null : text(st.paper, `${p}.paper`, 1, 200);
        if (paper && kind && kind !== "CBT" && kind !== "WRITTEN") err(`${p}.paper`, "Only a written stage (CBT / WRITTEN) points at a paper.");
        const details: Record<string, string | number | boolean> = {};
        if (st.details !== undefined && st.details !== null) {
          if (!isObj(st.details) || Object.keys(st.details).length > 20) err(`${p}.details`, 'An object of at most 20 plain values (e.g. { "male": "5 km in 24 minutes" }).');
          else
            for (const [k, v] of Object.entries(st.details)) {
              if (!/^[a-z0-9_]{1,40}$/.test(k)) err(`${p}.details.${k}`, "Keys are short lower-case words (a–z, 0–9, _).");
              else if (typeof v === "number" || typeof v === "boolean") details[k] = v;
              else {
                const t = text(v, `${p}.details.${k}`, 1, 300);
                if (t) details[k] = t;
              }
            }
        }
        const u = uncertainOf(st, p, uncertain);
        if (kind && name && nature) (selection as CheckedSelectionStage[]).push({ stage: kind, name, nature, paper, details, uncertain: u.uncertain, uncertain_reason: u.reason });
      });
    }
  }

  if (errors.length) return { ok: false, errors };
  const value: CheckedPattern = { source, stages, selection, uncertain };
  return { ok: true, value, payload: toCreatePayload(value) };
}

/** The payload fn_exam_pattern_intake_create (157) takes: subject NAMES resolved to master ids; nothing else added. */
export function toCreatePayload(v: CheckedPattern): Record<string, unknown> {
  return {
    source: { notification: v.source.notification, ...(v.source.date ? { date: v.source.date } : {}), ...(v.source.url ? { url: v.source.url } : {}) },
    stages: v.stages.map((s) => ({
      tier: s.tier,
      name: s.name,
      questions: s.questions,
      marks: s.marks,
      duration_minutes: s.durationMinutes,
      negative_marking: { type: s.negativeType, value: s.negativeValue },
      uncertain: s.uncertain,
      ...(s.uncertainReason ? { uncertain_reason: s.uncertainReason } : {}),
      sections: s.sections.map((c) => ({
        subject_id: c.subjectId,
        name: c.name,
        questions: c.questions,
        marks_per_question: c.marksPerQuestion,
        negative_mark: c.negativeMark,
        ...(c.durationMinutes !== null ? { duration_minutes: c.durationMinutes } : {}),
        ...(c.choiceGroup ? { choice_group: c.choiceGroup } : {}),
      })),
    })),
    ...(v.selection
      ? { selection_process: v.selection.map((s) => ({ stage: s.stage, name: s.name, nature: s.nature, ...(s.paper ? { paper: s.paper } : {}), details: s.details, uncertain: s.uncertain, ...(s.uncertain_reason ? { uncertain_reason: s.uncertain_reason } : {}) })) }
      : {}),
  };
}
