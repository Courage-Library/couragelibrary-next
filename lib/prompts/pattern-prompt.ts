/**
 * PATTERN-INTAKE-1 P1 (migration 157): the PATTERN prompt — the owner copies it on Mock Tests › Patterns ("Generate
 * prompt"), the AI researches the latest official notification, and its JSON answer is pasted back and checked
 * (lib/patterns/pattern-intake-contract.ts). The exam, cycle and the master subject names come from the database; the AI
 * only fills numbers the owner then reviews one by one. OFFICIAL-SECTION-NAMES-1: each section carries the OFFICIAL
 * section name ("name", what students see) and the master subject it links to ("subject"). PATTERN_TEMPLATE_V1 is the code v1 (served until a PATTERN row is
 * saved + activated through the audited RPCs AFTER production runs this code — DEPLOY-BEFORE-ACTIVATE).
 */
import { PATTERN_INTAKE_CONTRACT, PATTERN_INTAKE_VERSION } from "@/lib/patterns/pattern-intake-contract";

export interface PatternPromptContext {
  examName: string;
  examSlug: string;
  cycleYear: number;
  /** the active master SUBJECT names (the only names a section may use) */
  subjects: string[];
  /** tier names the chosen cycle already has (left out of the answer) */
  existingTiers: string[];
}

export function patternPromptValues(ctx: PatternPromptContext): Record<string, string> {
  return {
    EXAM_NAME: ctx.examName,
    EXAM_SLUG: ctx.examSlug,
    CYCLE: String(ctx.cycleYear),
    SUBJECTS: ctx.subjects.map((s) => `- ${s}`).join("\n"),
    EXISTING_TIERS: ctx.existingTiers.join(", "),
  };
}

export const PATTERN_TEMPLATE_V1 = `You are an expert on Indian government recruitment exams. Research the LATEST OFFICIAL notification of the exam
"{{EXAM_NAME}}" for the {{CYCLE}} cycle (the recruiting body's own notice; if the {{CYCLE}} notice is not out yet, the most
recent one, and say so in "source").

TASK: give the EXAM PATTERN as strict JSON: every written stage (tier / paper) with its sections, and the non-written
selection stages. Numbers only from the notification — never guess. If a value is not stated clearly, set
"uncertain": true with a short "uncertain_reason" on that stage or section.

RULES
1. "stages" = the WRITTEN stages only (CBT / written paper), one object per tier: questions, marks, duration_minutes,
   negative_marking { "type": "none" | "fixed" | "fractional", "value" } ("fixed" = marks deducted per wrong answer).
2. Each section has TWO names:
   - "name": the section's OFFICIAL name exactly as the notification writes it (e.g. "Elementary Mathematics") — this is
     what students see;
   - "subject": the master subject it belongs to — EXACTLY one of these names (copy the name, nothing else):
{{SUBJECTS}}
   Example: "name": "Elementary Mathematics", "subject": "Quantitative Aptitude". When the official name is the same as
   the master name, write it in both. If no master subject fits, write the official name in both: the check will say so.
3. A stage's questions and marks must equal the sum of its sections.
4. "Choose one" sections (e.g. the candidate takes English OR Hindi): give each alternative its own section with the
   same "choice_group" (e.g. "language"); count ONE of them in the stage totals. Alternatives have the same questions,
   marks per question and negative mark.
5. PET, PST, PMT, medical, document verification, interview, typing / skill tests are NEVER sections: list them under
   "selection_process" (stage one of CBT, WRITTEN, TYPING, SKILL, PET, PST, MEDICAL, DV, INTERVIEW, OTHER; nature
   QUALIFYING or MERIT; short plain "details" such as { "male": "5 km in 24 minutes" }).
{{#EXISTING_TIERS}}6. This cycle already has these tiers — leave them OUT of the answer: {{EXISTING_TIERS}}
{{/EXISTING_TIERS}}
OUTPUT: ONE strict JSON object, nothing else — no prose, no code fences. Exactly this shape:
{
  "contract": "${PATTERN_INTAKE_CONTRACT}", "contract_version": ${PATTERN_INTAKE_VERSION},
  "exam": "{{EXAM_SLUG}}", "cycle_year": {{CYCLE}},
  "source": { "notification": "official notice name", "date": "YYYY-MM-DD", "url": "https://…" },
  "stages": [
    { "tier": "Tier 1 (CBE)", "questions": 80, "marks": 160, "duration_minutes": 60,
      "negative_marking": { "type": "fixed", "value": 0.5 },
      "sections": [
        { "name": "<official section name 1>", "subject": "<master subject 1>", "questions": 20, "marks_per_question": 2, "negative_mark": 0.5 },
        { "name": "<official section name 2>", "subject": "<master subject 2>", "questions": 20, "marks_per_question": 2, "negative_mark": 0.5 },
        { "name": "<official section name 3>", "subject": "<master subject 3>", "questions": 20, "marks_per_question": 2, "negative_mark": 0.5 },
        { "name": "<official language A section>", "subject": "<language A>", "questions": 20, "marks_per_question": 2, "negative_mark": 0.5, "choice_group": "language" },
        { "name": "<official language B section>", "subject": "<language B>", "questions": 20, "marks_per_question": 2, "negative_mark": 0.5, "choice_group": "language" }
      ] }
  ],
  "selection_process": [ { "stage": "PET", "name": "Physical Efficiency Test", "nature": "QUALIFYING" } ]
}`;
