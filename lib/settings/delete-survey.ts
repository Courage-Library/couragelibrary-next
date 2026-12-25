/**
 * ONBOARD-FIX-1 (mockup v4) — the "Delete my account" survey: 4 questions, one at a time, fixed choices only (no free
 * text), each may be skipped; then "Are you sure?" with a tick box. Pure: the popup and the offline gate use the same
 * rules, so the request can never be sent from a question step or without the tick.
 * Part A: answers stay in the browser (nothing is stored); Part B (migration 188) stores the CODES only, with no user id,
 * the month only, and only inside an in-app deletion request (ACCOUNT_DELETION_ENABLED on).
 */
export type SurveyQuestion = { id: "reason" | "used_for" | "stay" | "come_back"; text: string; choices: readonly { code: string; label: string }[] };

export const SURVEY: readonly SurveyQuestion[] = [
  {
    id: "reason",
    text: "Why do you want to delete your account?",
    choices: [
      { code: "finished_exam", label: "I finished my exam" },
      { code: "elsewhere", label: "I am preparing somewhere else" },
      { code: "few_questions", label: "Not enough questions for my exam" },
      { code: "bugs", label: "Too many problems or bugs" },
      { code: "privacy", label: "Privacy worries" },
      { code: "other", label: "Other reason" },
    ],
  },
  {
    id: "used_for",
    text: "How long did you use Courage Library?",
    choices: [
      { code: "lt_week", label: "Less than a week" },
      { code: "weeks", label: "A few weeks" },
      { code: "months", label: "A few months" },
      { code: "gt_6_months", label: "More than 6 months" },
    ],
  },
  {
    id: "stay",
    text: "What would have made you stay?",
    choices: [
      { code: "more_mocks", label: "More mock tests" },
      { code: "more_questions", label: "More questions for my exam" },
      { code: "hindi", label: "Hindi content" },
      { code: "explanations", label: "Better explanations" },
      { code: "nothing", label: "Nothing, I just don't need it" },
    ],
  },
  {
    id: "come_back",
    text: "Would you come back if we fixed this?",
    choices: [
      { code: "yes", label: "Yes" },
      { code: "maybe", label: "Maybe" },
      { code: "no", label: "No" },
    ],
  },
];

/** steps 0–3 = the questions, 4 = "Are you sure?" */
export const CONFIRM_STEP = SURVEY.length;
export type SurveyAnswers = readonly (string | null)[];

export const isChoice = (step: number, code: unknown): boolean => typeof code === "string" && !!SURVEY[step]?.choices.some((c) => c.code === code);
/** Next needs an answer; Skip never does */
export const canNext = (step: number, answers: SurveyAnswers): boolean => step < CONFIRM_STEP && isChoice(step, answers[step]);
export const nextStep = (step: number): number => Math.min(CONFIRM_STEP, step + 1);
export const previousStep = (step: number): number => Math.max(0, step - 1);
/** the request button exists only on the confirm step, and works only with the tick */
export const canRequestDeletion = (step: number, ticked: boolean): boolean => step === CONFIRM_STEP && ticked === true;

/**
 * ONBOARD-FIX-1 Part B (migration 188; owner 26 Dec 2026: fixed choices, no user id, no free text, month only, 12 months).
 * With the in-app deletion ON the answers travel from the Settings popup to the confirm screen in sessionStorage (this
 * tab only, never in a URL), go to the server as ONE form field, are checked again here, and are written by
 * fn_request_account_deletion only inside the deletion request (which checks every code once more).
 */
export type SurveyPayload = Partial<Record<SurveyQuestion["id"], string>>;
export const SURVEY_STORAGE_KEY = "cl-delete-survey";
export const SURVEY_FIELD = "survey";
const SURVEY_MAX_CHARS = 200;

/** the valid answers only (a skipped or unknown answer is left out); null when nothing is left */
export function surveyPayload(answers: SurveyAnswers): SurveyPayload | null {
  const out: SurveyPayload = {};
  SURVEY.forEach((q, i) => {
    if (isChoice(i, answers[i])) out[q.id] = answers[i] as string;
  });
  return Object.keys(out).length > 0 ? out : null;
}

/** the form field / storage text → the valid answers or null; anything else (not JSON, an array, too long) → null */
export function parseSurveyField(raw: unknown): SurveyPayload | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > SURVEY_MAX_CHARS) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  return surveyPayload(SURVEY.map((q) => (typeof o[q.id] === "string" ? (o[q.id] as string) : null)));
}
