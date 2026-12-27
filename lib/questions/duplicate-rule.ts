/**
 * IMPORTER-FIXPACK (F9, F10, F7; owner rule 17 Dec 2026) — when two questions are the same question. Pure and client-safe:
 * Gate 5 (question-validation.service.ts) decides with it, the bulk importer's step 3 labels with it, and migration 175 is the
 * same rule in SQL (fn_import_question_drafts, fn_update_question_draft, fn_create_question_revision). DUP-KEY-OPTIONS: the review
 * drawer's "no duplicate" check and Approve (one question and a passage set) decide with it too (sameChecksumMatches).
 *
 *   EXACT DUPLICATE (refused)   same wording + figures (the database checksum, unchanged) AND the same 4 options (text after
 *                               the checksum's own normalisation + the option's picture; any order) AND the same right answer
 *   CONFLICTING ANSWER (refused) the same wording, figures and options, but another option is the right answer
 *   LIKELY DUPLICATE (warning)  similar wording (≥ 0.70, letter pairs) and all 4 options the same — it imports
 *   POSSIBLE DUPLICATE (warning) similar wording and 3 of the 4 options the same — it imports
 *   SAME WORDING, OTHER FIGURES (warning, unchanged since BULK-IMPORT-IMAGES option B) very similar wording (≥ 0.85) with
 *                               another question figure or other option pictures — it imports; the reviewer checks
 *   anything else               another question: same wording with other options ("Find the odd one out.") — nothing is said
 * The right answer is compared as the right OPTION (its text + picture), never as its letter: the same options in another
 * order with the same right option are the same question.
 * Gate: scripts/test_importer_fixpack.cjs (FIX-DUP) + scripts/db/test-importer-fixpack-local.cjs (175, SQL = this rule).
 */
import { QF_NEAR_DUP_REJECT_THRESHOLD, QF_NEAR_DUP_WARN_THRESHOLD } from "@/types/question-factory";

/** what the database checksum hashes, before the hash (SQL fn_question_stem_checksum): case, punctuation and spacing do not
 *  count; decimal points do. Option texts are compared with the same rule. */
export function checksumText(text: unknown): string {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[!"#$&'(),:;?@[\]\\_`{|}~“”‘’«»…–—·।॥]/g, " ")
    .replace(/(^|[^0-9])\.|\.([^0-9]|$)/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

/** the picture's content hash at the end of one of our image links; "" for none */
export function pictureHash(url: unknown): string {
  return /([0-9a-f]{64})\.webp$/.exec(typeof url === "string" ? url : "")?.[1] ?? "";
}

/** the near-duplicate text rule (unchanged): lower case, letters / numbers / maths signs, one space */
export function comparisonText(text: unknown): string {
  let t = String(text ?? "");
  try {
    t = t.normalize("NFKC");
  } catch {
    /* keep as is */
  }
  return t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+\-*/=<>^%\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * the wording's letter pairs (with the word edges): what "similar wording" is measured on. A look-alike is only ever named with
 * all 4 (or 3 of 4) options the same, so the measure may see one changed word: "Choose the synonym of ABATE." and "Choose the
 * antonym of ABATE." are 0.76 alike (word trigrams saw 0.00 and missed the owner's own example); unrelated questions stay low.
 */
export function shingles(text: unknown): Set<string> {
  const t = ` ${comparisonText(text)} `;
  const out = new Set<string>();
  for (let i = 0; i + 2 <= t.length; i++) out.add(t.slice(i, i + 2));
  return out;
}

/**
 * IMPORTER-FIXPACK F9 (owner, 18 Dec 2026: "zero false warnings between different words"): the word a question is ABOUT, as the
 * question marks it — underlined ([[u]]word[[/u]], the shared underline marks), in double quotes, or in CAPITALS. Real synonym
 * questions share their whole sentence ("Select the most appropriate synonym of the given word. ESOTERIC") and differ only in this
 * word, so the wording alone looks alike; the word tells them apart. Lower case, sorted, each once; none = [].
 */
export function keyWords(text: unknown): string[] {
  const t = String(text ?? "");
  const found: string[] = [];
  for (const m of t.matchAll(/\[\[u\]\]([\s\S]*?)\[\[\/u\]\]/g)) found.push(m[1]);
  const plain = t.replace(/\[\[\/?u\]\]/g, " ");
  for (const m of plain.matchAll(/["“]([^"“”\n]{1,40})["”]/g)) found.push(m[1]);
  for (const m of plain.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{Lu}'’-]{2,}(?![\p{L}\p{N}])/gu)) found.push(m[0]);
  return [...new Set(found.map((w) => comparisonText(w)).filter(Boolean))].sort();
}
/** each question names a word the other does not: two questions about different words (one side only adding a word, such as an
 *  exam's name in capitals, is not enough) */
export function otherKeyWords(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  return a.some((w) => !b.includes(w)) && b.some((w) => !a.includes(w));
}

export function setSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  a.forEach((s) => {
    if (b.has(s)) inter++;
  });
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export interface QuestionLike {
  stem: string;
  question_image_url?: string | null;
  options?: ReadonlyArray<{ key?: string | null; text?: string | null; option_image_url?: string | null }> | null;
  /** the letter of the right option; null / missing = not known */
  correctKey?: string | null;
  /** PASSAGE-GROUPS P1: the passage of a question of a set; null / missing = a normal question */
  passage?: string | null;
}

export interface QuestionIdentity {
  /** checksumText of the wording */
  wording: string;
  /** the question figure's hash, "" for none */
  figure: string;
  /** one id per option (text rule + picture), sorted */
  options: string[];
  /** the right option's id; null when the answer is not known */
  answer: string | null;
  shingles: Set<string>;
  /** keyWords of the wording (F9) */
  keys: string[];
  /** PASSAGE-GROUPS P1: checksumText of the question's passage, "" for a normal question */
  passage: string;
}

export const optionId = (o: { text?: string | null; option_image_url?: string | null }) => `${checksumText(o.text)}\u0001${pictureHash(o.option_image_url)}`;

export function questionIdentity(q: QuestionLike): QuestionIdentity {
  const opts = (q.options ?? []).map((o) => ({ key: String(o?.key ?? "").trim().toUpperCase(), id: optionId(o ?? {}) }));
  const key = String(q.correctKey ?? "").trim().toUpperCase();
  const right = key ? opts.find((o) => o.key === key) : undefined;
  return {
    wording: checksumText(q.stem),
    figure: pictureHash(q.question_image_url),
    options: opts.map((o) => o.id).sort(),
    answer: right ? right.id : null,
    shingles: shingles(q.stem),
    keys: keyWords(q.stem),
    passage: q.passage ? checksumText(q.passage) : "",
  };
}

/** how many options the two questions share (each option counted once) */
export function optionOverlap(a: ReadonlyArray<string>, b: ReadonlyArray<string>): number {
  const left = [...b];
  let n = 0;
  for (const x of a) {
    const i = left.indexOf(x);
    if (i >= 0) {
      n++;
      left.splice(i, 1);
    }
  }
  return n;
}

export type DuplicateVerdict =
  | { kind: "exact" }
  | { kind: "conflict" }
  | { kind: "likely"; similarity: number }
  | { kind: "possible"; similarity: number; shared: number }
  | { kind: "figures"; similarity: number };

/**
 * The verdict for a new question `a` against `b`. `sameChecksum` = the database's own answer (wording + figures, unchanged
 * checksum) when it is known; without it the wording, the figure and the option pictures are compared here (the same text).
 * An unknown right answer on either side counts as the same answer (fail closed: refused as an exact duplicate).
 */
export function duplicateVerdict(a: QuestionIdentity, b: QuestionIdentity, sameChecksum?: boolean): DuplicateVerdict | null {
  // PASSAGE-GROUPS P1 (owner): a question of another passage (or one without a passage) is another question — "Blank 1" of
  // two cloze passages is never a duplicate; inside one passage the rule below applies unchanged
  if ((a.passage ?? "") !== (b.passage ?? "")) return null;
  const pics = (q: QuestionIdentity) => q.options.map((o) => o.split("\u0001")[1]).filter(Boolean).sort().join(" ");
  const sameText = sameChecksum ?? (a.wording === b.wording && a.figure === b.figure && pics(a) === pics(b));
  const sameOptions = a.options.length === b.options.length && a.options.every((o, i) => o === b.options[i]);
  if (sameText && sameOptions) return a.answer === null || b.answer === null || a.answer === b.answer ? { kind: "exact" } : { kind: "conflict" };
  // F9: questions about different words are different questions, however alike their sentence (the exact rule above is unchanged)
  if (otherKeyWords(a.keys, b.keys)) return null;
  const similarity = setSimilarity(a.shingles, b.shingles);
  // another question figure, or other option pictures: another question; very similar wording is still worth a look
  if (a.figure !== b.figure || pics(a) !== pics(b)) return similarity >= QF_NEAR_DUP_REJECT_THRESHOLD ? { kind: "figures", similarity } : null;
  if (similarity < QF_NEAR_DUP_WARN_THRESHOLD) return null;
  const all = Math.max(a.options.length, b.options.length);
  const shared = optionOverlap(a.options, b.options);
  if (all > 0 && shared === all) return { kind: "likely", similarity };
  if (all >= 4 && shared === all - 1) return { kind: "possible", similarity, shared };
  return null;
}

/** DUP-KEY-OPTIONS: the other questions the review check found — each question once, an exact copy wins over a conflict */
export interface SameChecksumMatches {
  /** same wording + figures, the same option set (any order) and the same right option */
  duplicates: string[];
  /** the same wording, figures and options, but another option is the right answer */
  conflicts: string[];
}

/**
 * DUP-KEY-OPTIONS (owner, 27 Dec 2026): the review / Approve check of one question against the other questions whose stored
 * database checksum is the SAME as its own (wording + figures; for a question of a passage set the checksum already carries its
 * passage). It decides with duplicateVerdict — the import's own rule, never a second copy — and only "exact" and "conflict"
 * count: the same wording with other options ("Identify the misspelt word." about other words) is another question.
 * `sameChecksum` = true is passed because the database already said the wording and figures are the same; the passage is left
 * out on both sides for the same reason (it is inside the checksum).
 */
export function sameChecksumMatches(mine: QuestionLike, others: ReadonlyArray<{ questionId: string; question: QuestionLike }>): SameChecksumMatches {
  const a = questionIdentity({ ...mine, passage: null });
  const duplicates = new Set<string>();
  const conflicts = new Set<string>();
  for (const o of others) {
    const v = duplicateVerdict(a, questionIdentity({ ...o.question, passage: null }), true);
    if (v?.kind === "exact") duplicates.add(o.questionId);
    else if (v?.kind === "conflict") conflicts.add(o.questionId);
  }
  duplicates.forEach((id) => conflicts.delete(id));
  return { duplicates: [...duplicates], conflicts: [...conflicts] };
}

/** "Which of the following is…" — the first ~80 characters of a question, for a message */
export function questionPreview(text: unknown, max = 80): string {
  const t = String(text ?? "").replace(/\[\[\/?u\]\]/g, "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** a duplicate message carries the existing question's id at its end, for the Bank link; the page shows it as a link */
export const QUESTION_REF = / \[question:([0-9a-f-]{36})\]$/;
export const questionRef = (questionId: string | null | undefined) => (questionId && /^[0-9a-f-]{36}$/.test(questionId) ? ` [question:${questionId}]` : "");
