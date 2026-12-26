/**
 * IMPORTER-PASSAGE-COPY (owner, 27 Dec 2026): the example behind the "See an example" link of the too-long passage hint.
 * Three CSV rows, the columns that matter for a set: a passage set of two questions (the passage once, on the first row)
 * and a question without a passage. The rules are the ones lib/questions/passage-set.ts checks (2–10 rows with the same
 * passage_key, side by side; passage_text on the first row only, 100–6,000 characters).
 */
export const PASSAGE_EXAMPLE_COLUMNS = ["passage_key", "passage_text", "question_text", "correct_answer"] as const;

export interface PassageExampleRow {
  row: number;
  passage_key: string;
  passage_text: string;
  question_text: string;
  correct_answer: string;
}

export const PASSAGE_EXAMPLE_ROWS: ReadonlyArray<PassageExampleRow> = [
  {
    row: 1,
    passage_key: "RC1",
    passage_text:
      "Read the passage and answer the questions. The old well at the edge of the village had been dry for years. When the rains failed again, the children…",
    question_text: "Why had the villagers stopped using the old well?",
    correct_answer: "B",
  },
  { row: 2, passage_key: "RC1", passage_text: "", question_text: "Which word in the passage means 'calm'?", correct_answer: "D" },
  { row: 3, passage_key: "", passage_text: "", question_text: "A question without a passage leaves both columns empty.", correct_answer: "A" },
];

/** what the example says under its rows */
export const PASSAGE_EXAMPLE_NOTE =
  "Rows 1 and 2 are one set: the same passage_key, side by side, the passage only on row 1. A set has 2 to 10 questions; the passage is 100 to 6,000 characters.";
