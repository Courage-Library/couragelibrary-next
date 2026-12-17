/**
 * ADMIN-UX-11: the importer's and the five checks' messages in plain words (display only — the checks and their messages
 * are unchanged). Used by Add questions › Bulk import and › Generate with AI.
 * Unknown messages are shown as they are.
 */
export function plainMessage(text: string): string {
  const rules: Array<[RegExp, string | ((...m: string[]) => string)]> = [
    [/^Row (\d+): question_text is empty$/, (_, n) => `Row ${n}: the question is empty.`],
    [/^Row (\d+): options missing A\/B\/C\/D keys$/, (_, n) => `Row ${n}: the options need A, B, C and D.`],
    [/^Row (\d+): options is not valid JSON — check double-quote escaping$/, (_, n) => `Row ${n}: the options could not be read — check the quotes ("" inside the cell).`],
    [/^Row (\d+): correct_answer "(.*)" must be A, B, C, or D$/, (_, n, v) => `Row ${n}: the answer "${v}" must be A, B, C or D.`],
    [/^Row (\d+): difficulty "(.*)" must be easy, medium, or hard$/, (_, n, v) => `Row ${n}: the difficulty "${v}" must be easy, medium or hard.`],
    [/^Row (\d+): category_id doesn't look like a standard UUID$/, (_, n) => `Row ${n}: the exam ID looks wrong — copy the prompt again.`],
    [/^Row (\d+): pattern_section_id doesn't look like a standard UUID$/, (_, n) => `Row ${n}: the section ID looks wrong — copy the prompt again.`],
    [/^Missing required columns: (.*)$/, (_, c) => `These columns are missing: ${c}.`],
    [/^All required columns found \((\d+) total columns\)$/, (_, c) => `All needed columns are there (${c} columns).`],
    [/^Unknown columns \(will be ignored\): (.*)$/, (_, c) => `These columns are not used and will be ignored: ${c}.`],
    // IMPORTER-FIXPACK (F2): this check is the CSV's FORMAT only (the rows' content is checked by the server)
    [/^All (\d+) rows passed structural validation$/, (_, n) => `All ${n} rows have the right columns.`],
    [/^Rows (\d+)–(\d+): (\d+) questions saved as DRAFT for review ✓$/, (_, a, b, n) => `Rows ${a}–${b}: ${n} imported as drafts.`],
    [/^Import Finished: (\d+) saved as DRAFT \(review & publish in Question Factory\), (\d+) rejected\.$/, (_, n, r) => `Done: ${n} imported as drafts, ${r} not imported.`],
  ];
  let out = text;
  for (const [re, to] of rules) {
    if (re.test(out)) {
      out = typeof to === "string" ? out.replace(re, to) : out.replace(re, to as (...m: string[]) => string);
      break;
    }
  }
  // server check messages inside "Rows a–b: n rejected — Row k: …" lines
  const plain = out
    .replace(/Image fields are not accepted here: [^.;]*(?:\.option_image_url[^.;]*)*\.?/g, "images are not accepted here. Use Bulk import for questions with figures.")
    .replace(/(\w+): an image inside the text is not accepted; use the image columns\.?/g, "an image inside the text is not accepted; put its link in the figure column or in the option.")
    .replace(/question_image is not one of our uploaded images\./g, "The figure is not one of our uploaded images.")
    .replace(/question_image was not found in our images\./g, "The figure was not found in our images.")
    .replace(/Image lookup failed \(fail-closed\): [^;]*/g, "The images could not be checked. Nothing was saved; try again.")
    .replace(/batch item "row-(\d+)"/g, "row $1 of this CSV")
    .replace(/explanationMd must be at least (\d+) characters\.?/g, "the explanation needs at least $1 characters.")
    .replace(/ rejected — /g, " not imported — ")
    // IMPORTER-FIXPACK (F12): a duplicate's Bank id is for a link, never text (screens that link read it before this)
    .replace(/ \[question:[0-9a-f-]{36}\]/g, "");
  // a message that was only a check's text starts with a capital letter
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}
