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

/** the function's text with the approved pieces undone; throws when a piece is missing or is there twice */
function promptBefore(body) {
  let out = body;
  for (const [before, after] of [...PROMPT_CHANGES].reverse()) {
    if (out.split(after).length !== 2) throw new Error(`the approved prompt text is not there exactly once: ${after.slice(0, 80)}`);
    out = out.replace(after, () => before);
  }
  return out;
}
module.exports = { PROMPT_CHANGES, promptBefore };
