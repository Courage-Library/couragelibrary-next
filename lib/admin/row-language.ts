/**
 * IMPORTER-FIXPACK (F27, F28) — a bulk-import row's language, and two warnings (never a block): the language column does not
 * match the script the question is written in, and a Hindi question in an English-only section. Pure and client-safe.
 * The language the import stores is the server's rule (question-csv-importer: "hi" / "hindi" = Hindi, anything else English).
 * Gate: scripts/test_importer_fixpack.cjs (FIX-LANG).
 */

export type RowLanguage = "hi" | "en";

/** the language the import will store for this row */
export function rowLanguage(r: Record<string, string>): RowLanguage {
  const v = String(r.language ?? "").trim().toLowerCase();
  return v === "hi" || v === "hindi" ? "hi" : "en";
}

export const LANGUAGE_NAME: Record<RowLanguage, string> = { hi: "Hindi", en: "English" };

/** the script most of the letters are in: Devanagari, Latin, or none (no letters) */
export function scriptOf(text: string): "devanagari" | "latin" | "none" {
  const deva = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (deva === 0 && latin === 0) return "none";
  return deva >= latin ? "devanagari" : "latin";
}

/** the question's own words: its text and its option texts (not the explanation, not the image links) */
function questionWords(r: Record<string, string>): string {
  let options = "";
  try {
    const o = JSON.parse(r.options ?? "");
    if (o && typeof o === "object") {
      options = Object.values(o as Record<string, unknown>)
        .map((v) => (v && typeof v === "object" ? String((v as { text?: unknown }).text ?? "") : String(v ?? "")))
        .filter((t) => !/^(?:https?:|\[IMAGE )/i.test(t.trim()))
        .join(" ");
    }
  } catch {
    /* unreadable options: the question text alone */
  }
  return `${r.question_text ?? ""} ${options}`.replace(/\[\[\/?u\]\]/g, " ");
}

/** an English-only section: its name says English (English Comprehension, English Language …) */
export const isEnglishOnlySection = (sectionName: string) => /\benglish\b/i.test(String(sectionName ?? ""));

/** the row's language warnings, in the order they matter; [] = nothing to say */
export function languageNotes(r: Record<string, string>, sectionName: string): string[] {
  const lang = rowLanguage(r);
  const script = scriptOf(questionWords(r));
  const out: string[] = [];
  if (lang === "en" && script === "devanagari") out.push("The language column says English, but the question is written in Hindi (Devanagari). Check the language column.");
  if (lang === "hi" && script === "latin") out.push("The language column says Hindi, but the question is written in English letters. Check the language column.");
  if (isEnglishOnlySection(sectionName) && (lang === "hi" || script === "devanagari")) out.push("This section is English-only: a Hindi question does not belong here.");
  return out;
}
