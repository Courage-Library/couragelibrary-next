/**
 * IMPORTER-FIXPACK (F3, F17) — the ONE rule that turns what a person or an AI writes for a past paper's exam into an exam.
 * Pure and client-safe. The bulk importer (question-csv-importer), the question Edit form (QuestionTaxonomyResolver
 * .pastPaperExamSlug) and step 3 of the importer (the PYQ line) all use it.
 *
 * "SSC CGL", "  ssc cgl ", "ssc-cgl" → the exam whose slug or display name has that key. Case, spaces and hyphens do not
 * count; any other character does ("SSC_CGL", "SSC%" name no exam: never a wildcard). Exactly one exam, or nothing: a text that fits two exams is never guessed (Gate 4 refuses it).
 * Gate: scripts/test_importer_fixpack.cjs (FIX-EXAM).
 */

export interface ExamRefRow {
  id: string;
  slug: string;
  title: string;
}

/** the comparison key: Unicode-normalised, lower case, any run of spaces / hyphens = one space */
export function examRefKey(text: unknown): string {
  let t = String(text ?? "");
  try {
    t = t.normalize("NFKC");
  } catch {
    /* keep as is */
  }
  return t.toLowerCase().replace(/[\s-]+/g, " ").trim();
}

/** the exam a text names (its id, slug or display name), or null when none or more than one fits */
export function matchExamRef<T extends ExamRefRow>(ref: unknown, exams: ReadonlyArray<T>): T | null {
  const raw = String(ref ?? "").trim();
  const key = examRefKey(raw);
  if (!key) return null;
  const byId = exams.find((e) => e.id === raw);
  if (byId) return byId;
  const hits = new Map<string, T>();
  for (const e of exams) if (examRefKey(e.slug) === key || examRefKey(e.title) === key) hits.set(e.id, e);
  return hits.size === 1 ? [...hits.values()][0] : null;
}
