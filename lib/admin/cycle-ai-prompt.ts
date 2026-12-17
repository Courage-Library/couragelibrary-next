/**
 * CYCLE-AI-PREFILL (owner, 2026-12-18): the prompt the owner copies into an external AI (with web search). The template is
 * the owner's text VERBATIM; only the {placeholders} are filled, in ONE pass (a value that itself looks like a placeholder
 * is never filled again). Values are made one line, without quotes / backslashes / backticks, so they cannot break the
 * prompt's JSON or its code fence. Pure: no React, no env, no network — the prompt is built in the browser and nothing is
 * sent anywhere by our servers.
 */
import { domainsText } from "@/lib/admin/cycle-ai-sources";

export const CYCLE_PROMPT_TEMPLATE = `You are extracting official recruitment dates for an Indian government exam. Accuracy matters more than completeness: a wrong date is worse than an empty one.

EXAM: {exam_full_name} ({exam_short_name})
CONDUCTING BODY: {conducting_body}
CYCLE: {cycle_year}
OFFICIAL WEBSITES (the ONLY allowed sources): {official_domains}
TODAY: {today_ist}
ALREADY SAVED (update only if the official source says otherwise): {current_values_or_none}

STEPS
1. Search the official websites above for the {cycle_year} notification, the exam calendar, and any corrigendum / revised schedule / notice for this exam.
2. Open the actual official notice or PDF. Use only what it states. Do not use coaching, news, job-alert or "sarkari" websites, and do not answer from memory.
3. If you cannot open an official source, return every value as null and explain in "notes".
4. If several official documents exist, the LATEST one wins (e.g. a corrigendum over the original notice, the final notice over the tentative calendar).

RULES
- Dates as YYYY-MM-DD (India dates). If only a month or "tentative month" is given, value = null and write it in "notes" (e.g. "Exam window: July 2026, no exact dates"). Never invent a day.
- "tentative": true when the source calls it tentative/expected/calendar; false only for dates fixed in the final notice or a later official notice.
- exam_window = the first stage of this cycle (e.g. Tier 1 / Prelims / CBT-1). Mention later stages in "notes".
- If the exam is held in several phases or a re-exam was announced, use the main window and describe the rest in "notes".
- number_of_posts: the official vacancy count; tentative if the notice says vacancies are tentative.
- source_quote: copy the exact words from the official document (max 25 words).
- source_url: the direct link to the official document the quote came from (must be on an official website above).

SELF-CHECK before answering
- Every non-null value has a source_quote and an official source_url.
- apply_opens ≤ apply_closes ≤ exam_window_start ≤ exam_window_end ≤ result_date; admit_card_date ≤ exam_window_start.
- No value came from a non-official website or from memory.
If a check fails, set that value to null and explain in "notes".

OUTPUT: exactly one \`\`\`json code block and nothing else:
{
  "exam": "{exam_short_name}",
  "cycle_year": {cycle_year},
  "official_notice_url": "<main official notice link or null>",
  "notification_date":   {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "apply_opens":         {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "apply_closes":        {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "admit_card_date":     {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "exam_window_start":   {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "exam_window_end":     {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "result_date":         {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "number_of_posts":     {"value": null, "tentative": false, "source_quote": null, "source_url": null},
  "notes": "<anything uncertain, month-only dates, later stages, conflicts between documents>"
}`;

export const PROMPT_SLOTS = ["exam_full_name", "exam_short_name", "conducting_body", "cycle_year", "official_domains", "today_ist", "current_values_or_none"] as const;
export type PromptSlot = (typeof PROMPT_SLOTS)[number];

/** the reply's field keys → the form's input names (the same order as the prompt) */
export const AI_DATE_FIELDS = [
  ["notification_date", "notificationDate", "Notification"],
  ["apply_opens", "applicationStartDate", "Apply opens"],
  ["apply_closes", "applicationEndDate", "Apply closes"],
  ["admit_card_date", "admitCardDate", "Admit card"],
  ["exam_window_start", "examWindowStart", "Exam window start"],
  ["exam_window_end", "examWindowEnd", "Exam window end"],
  ["result_date", "resultDate", "Result"],
] as const;
export const AI_POSTS_FIELD = ["number_of_posts", "totalVacancies", "Number of posts"] as const;

/** one line; no quote, backslash or backtick; at most `max` characters */
export function slotValue(v: unknown, max = 300): string {
  return String(v ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/["\\`]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export interface PromptInput {
  examFullName: string;
  examShortName: string;
  conductingBody: string;
  cycleYear: number;
  domains: readonly string[];
  todayIst: string;
  /** the saved cycle (Edit); null for a new cycle */
  saved: SavedCycle | null;
}

export interface SavedCycle {
  notificationDate: string | null;
  applicationStartDate: string | null;
  applicationEndDate: string | null;
  admitCardDate: string | null;
  examWindowStart: string | null;
  examWindowEnd: string | null;
  resultDate: string | null;
  totalVacancies: number | null;
  officialNoticeUrl: string | null;
  datesTentative?: boolean;
}

const dayOf = (v: string | null | undefined) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** "{current_values_or_none}": the saved values in the reply's own key names, or "none" */
export function currentValuesText(saved: SavedCycle | null): string {
  if (!saved) return "none";
  const parts: string[] = [];
  for (const [key, name] of AI_DATE_FIELDS) {
    const d = dayOf(saved[name as keyof SavedCycle] as string | null);
    if (d) parts.push(`${key} = ${d}`);
  }
  if (typeof saved.totalVacancies === "number") parts.push(`number_of_posts = ${saved.totalVacancies}`);
  if (saved.officialNoticeUrl) parts.push(`official_notice_url = ${saved.officialNoticeUrl}`);
  if (parts.length && saved.datesTentative) parts.push("dates marked tentative");
  return parts.length ? parts.join("; ") : "none";
}

/** Fill the template (one pass). */
export function renderCyclePrompt(input: PromptInput): string {
  const values: Record<PromptSlot, string> = {
    exam_full_name: slotValue(input.examFullName),
    exam_short_name: slotValue(input.examShortName),
    conducting_body: slotValue(input.conductingBody),
    cycle_year: String(Math.trunc(input.cycleYear)),
    official_domains: slotValue(domainsText(input.domains)),
    today_ist: slotValue(input.todayIst),
    current_values_or_none: slotValue(currentValuesText(input.saved), 4000) || "none",
  };
  return CYCLE_PROMPT_TEMPLATE.replace(/\{(exam_full_name|exam_short_name|conducting_body|cycle_year|official_domains|today_ist|current_values_or_none)\}/g, (_, k: PromptSlot) => values[k]);
}
