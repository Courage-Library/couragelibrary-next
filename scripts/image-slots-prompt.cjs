/**
 * IMAGE-SLOTS (owner approved the exact text, 16 Dec 2026): the 13 pieces of handleGeneratePrompt that changed from links to
 * image markers — [before, after], in the order of the source. The gates that pin the prompt (U-07, U-14, BULK-IMPORTER-2
 * B-02, IMAGE-SLOTS) put the old pieces back and then require the OLD hash: any other change to the prompt still fails.
 */
const PROMPT_CHANGES = [
  [
    "text question + figure image (question_image = URL) + text options (options_type = text)",
    "text question + figure image (question_image = image marker) + text options (options_type = text)"
  ],
  [
    "figure image question (question_image = URL) + text options (options_type = text)",
    "figure image question (question_image = image marker) + text options (options_type = text)"
  ],
  [
    "each option value is a URL (options_type = image)",
    "each option value is an image marker (options_type = image)"
  ],
  [
    "- I will provide image URLs with filenames like q1_A.png, q1_B.png, q3_fig.png etc.",
    "- Where a question or an option has a picture, write an image marker in its place. I add the pictures later. NEVER write a link."
  ],
  [
    "- Match each URL to the correct question number and option from the filename.",
    "- The number in a marker is the question's number in the paper I give you. If there are no numbers, count 1, 2, 3. NEVER use the same marker twice."
  ],
  [
    "where each value is a plain URL string.",
    "where each value is that option's image marker."
  ],
  [
    "{\"A\":{\"text\":\"...\",\"image\":\"URL\"},...}",
    "{\"A\":{\"text\":\"...\",\"image\":\"[IMAGE ${imgCode}-Q1-A]\"},...}"
  ],
  [
    "\"{\"\"A\"\":\"\"https://example.com/q1_A.png\"\",\"\"B\"\":\"\"https://example.com/q1_B.png\"\",\"\"C\"\":\"\"https://example.com/q1_C.png\"\",\"\"D\"\":\"\"https://example.com/q1_D.png\"\"}\"\n\nWRONG",
    "\"{\"\"A\"\":\"\"[IMAGE ${imgCode}-Q1-A]\"\",\"\"B\"\":\"\"[IMAGE ${imgCode}-Q1-B]\"\",\"\"C\"\":\"\"[IMAGE ${imgCode}-Q1-C]\"\",\"\"D\"\":\"\"[IMAGE ${imgCode}-Q1-D]\"\"}\"\n\nWRONG"
  ],
  [
    "{\"A\":\"https://example.com/q1_A.png\",\"B\":\"https://example.com/q1_B.png\"}",
    "{\"A\":\"[IMAGE ${imgCode}-Q1-A]\",\"B\":\"[IMAGE ${imgCode}-Q1-B]\"}"
  ],
  [
    "Image example: \"{\"\"A\"\":\"\"https://example.com/q1_A.png\"\",\"\"B\"\":\"\"https://example.com/q1_B.png\"\",\"\"C\"\":\"\"https://example.com/q1_C.png\"\",\"\"D\"\":\"\"https://example.com/q1_D.png\"\"}\"",
    "Image example: \"{\"\"A\"\":\"\"[IMAGE ${imgCode}-Q1-A]\"\",\"\"B\"\":\"\"[IMAGE ${imgCode}-Q1-B]\"\",\"\"C\"\":\"\"[IMAGE ${imgCode}-Q1-C]\"\",\"\"D\"\":\"\"[IMAGE ${imgCode}-Q1-D]\"\"}\""
  ],
  [
    "NEVER format URLs as markdown links like [text](url) — use the plain URL string only.",
    "An option that is a picture = its marker only, NEVER a link. All four are pictures: options_type = image. Only some are: options_type = mixed."
  ],
  [
    "Plain URL string if question has a figure, else leave blank \"\".",
    "Image marker [IMAGE ${imgCode}-Q<question number>] if question has a figure (example: [IMAGE ${imgCode}-Q4]), NEVER a link. Else leave blank \"\"."
  ],
  [
    "- Double-check: URLs must be plain strings like https://... — NEVER as markdown [text](url) format.",
    "- Double-check: every picture is an image marker like [IMAGE ${imgCode}-Q4], alone in its cell or option — NEVER a link, and never the same marker twice."
  ]
];

/**
 * IMPORTER-POLISH-B (owner, 17 Dec 2026, item 5): the ONE later prompt change, the explanation rule. Undone in the same way, so
 * the old hash still guards everything else.
 */
const EXPLANATION_CHANGE = [
  "7. explanation     — Short explanation for why the answer is correct. Blank if unknown.\n",
  "7. explanation     — REQUIRED for every row, at least 40 characters: why the answer is correct, in your own words. Never copy an explanation from the source, a book or a website. NEVER leave it blank.\n",
];
/** IMPORTER-POLISH-B (items 2 and 4): the two lines handleImportToDatabase gained, right after language; undone before its hash */
const IMPORT_LINES = "\n        ...optionalCells(r),\n        explanation_ai: explanationsAreAi,";
/** IMPORTER-FIXPACK (F8, owner 17 Dec 2026): each slice also sends its rows' CSV text, so the server counts their cells itself */
const IMPORT_CALL = ["importBulkQuestionsAction(batchRecords)", 'importBulkQuestionsAction(batchRecords, "commit", csvSourceAt(i, slice.length))'];
/** PASSAGE-GROUPS P1 (owner "go", 26 Dec 2026): an import slice never splits a passage set — the slices come from
 *  importSlices (lib/questions/passage-set.ts sliceBounds) and a slice's last row is its own end; undone before the hash */
const PASSAGE_IMPORT_CHANGES = [
  ["    for (let i = 0; i < parsedRows.length; i += BATCH_SIZE) {\n      const slice = parsedRows.slice(i, i + BATCH_SIZE);", "    for (const [i, end] of importSlices(parsedRows, BATCH_SIZE)) {\n      const slice = parsedRows.slice(i, end);"],
  ["      const to = Math.min(i + BATCH_SIZE, parsedRows.length);", "      const to = end;"],
  ["      const doneCount = Math.min(i + BATCH_SIZE, parsedRows.length);", "      const doneCount = end;"],
];
/** PASSAGE-GROUPS P1: handleValidateCsv knows a set's columns (passage_key, passage_text, passage_title, passage_kind) */
const PASSAGE_COLUMNS = " && !(PASSAGE_COLS as readonly string[]).includes(c)";
function importBefore(body) {
  for (const [before, after] of PASSAGE_IMPORT_CHANGES) {
    if (body.split(after).length !== 2) throw new Error(`the approved passage-set import line is not there exactly once: ${after.slice(0, 60)}`);
    body = body.replace(after, () => before);
  }
  if (body.split(IMPORT_CALL[1]).length !== 2) throw new Error("the approved import call is not there exactly once");
  body = body.replace(IMPORT_CALL[1], () => IMPORT_CALL[0]);
  const at = body.indexOf(IMPORT_LINES);
  const language = "        language: r.language,";
  if (body.split(IMPORT_LINES).length !== 2 || at !== body.indexOf(language) + language.length) throw new Error("the approved import lines are not there exactly once, right after language");
  return body.replace(IMPORT_LINES, "");
}

/** IMPORTER-POLISH-B (item 2): handleValidateCsv knows the optional columns; that one condition is undone before its hash */
const KNOWN_COLUMNS = ["(c) => !ALL_COLS.includes(c)", "(c) => !ALL_COLS.includes(c) && !OPTIONAL_COLS.includes(c)"];
function validateBefore(body) {
  if (body.split(KNOWN_COLUMNS[1] + PASSAGE_COLUMNS).length !== 2) throw new Error("the approved passage-set column check is not there exactly once");
  body = body.replace(PASSAGE_COLUMNS, "");
  if (body.split(KNOWN_COLUMNS[1]).length !== 2) throw new Error("the approved column check is not there exactly once");
  return body.replace(KNOWN_COLUMNS[1], () => KNOWN_COLUMNS[0]);
}

/** the function's text with the approved pieces undone; throws when a piece is missing or is there twice */
function promptBefore(body) {
  let out = body;
  for (const [before, after] of [...PROMPT_CHANGES, EXPLANATION_CHANGE].reverse()) {
    if (out.split(after).length !== 2) throw new Error(`the approved prompt text is not there exactly once: ${after.slice(0, 80)}`);
    out = out.replace(after, () => before);
  }
  return out;
}
module.exports = { PROMPT_CHANGES, EXPLANATION_CHANGE, IMPORT_CALL, PASSAGE_IMPORT_CHANGES, PASSAGE_COLUMNS, promptBefore, importBefore, validateBefore };
