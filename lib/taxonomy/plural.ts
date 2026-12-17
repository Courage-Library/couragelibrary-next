/**
 * IMPORTER-FIXPACK (F6) — a topic name without its English plural endings, so "Synonym" finds Synonyms and "Analogies"
 * finds Analogy. Pure and client-safe. Applied to BOTH sides of a comparison after normalizeTaxonomyName (the master tree's
 * own rule, unchanged): it is only ever used to compare two names, never stored and never shown.
 *   word ending "ies" (5+ letters) → "y"      Analogies → analogy, Series → sery (both sides, so they still meet)
 *   word ending "s" (4+ letters), not "ss", "us", "is" → without the "s"     Synonyms → synonym, Idioms → idiom
 * Two different topics that meet this way stay "two topics have this name": nothing is guessed (the callers refuse).
 * Gate: scripts/test_importer_fixpack.cjs (FIX-TOPIC).
 */
import { normalizeTaxonomyName } from "@/lib/taxonomy/normalize";

function singular(word: string): string {
  if (word.length >= 5 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length >= 4 && word.endsWith("s") && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/** normalizeTaxonomyName, then every word without its plural ending */
export function pluralFreeName(input: string | null | undefined): string {
  return normalizeTaxonomyName(input)
    .split(" ")
    .filter(Boolean)
    .map(singular)
    .join(" ");
}
