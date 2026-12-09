/**
 * QUESTION-SUBTOPIC-MAP (migration 164; owner S-4 A, S-5 A): the KEYWORD suggester — which subtopic of its topic a question
 * most likely belongs to, with the evidence (matched names / outline phrases / keywords). Pure and deterministic (no
 * data access, no randomness, ties broken by subtopic id); safe in client components. It only SUGGESTS: every result is
 * stored as a PENDING suggestion and changes nothing until a reviewer approves it (fn_question_subtopic_apply).
 *   - a topic with ONE active subtopic → "single" (S-5: shown as a suggestion to approve, never auto-applied)
 *   - else every sibling subtopic is scored on the question's text (stem + options + explanation):
 *       +3   its name / Hindi name / an alias appears as a whole phrase
 *       +1.5 a short (≤ 4 words) outline line appears as a whole phrase
 *       +1/df a distinctive keyword (name, aliases, outline) of the subtopic appears (df = how many siblings share it;
 *             a keyword every sibling shares counts nothing)
 *   - the STANDARD threshold (S-4 A, the Step 0 "226" behaviour): best ≥ 1 AND best − runner-up ≥ 1 AND best ≥ 1.5 ×
 *     runner-up → "matched"; best < 1 → "none"; else "ambiguous" (no suggestion: the AI paste flow or a reviewer decides).
 * Gate: scripts/test_question_subtopic_map.cjs (QUESTION-SUBTOPIC-MAP).
 */

export interface SubtopicVocab {
  id: string;
  topicId: string;
  name: string;
  nameHi: string | null;
  aliases: string[];
  outline: string[];
}

export interface QuestionText {
  id: string;
  topicId: string;
  stem: string;
  options: string[];
  explanation: string | null;
}

export interface SubtopicEvidence {
  score: number;
  runnerUp: number | null;
  phrases: string[];
  keywords: string[];
}

export type SuggestKind = "single" | "matched" | "ambiguous" | "none";

export interface SubtopicSuggestion {
  questionId: string;
  kind: SuggestKind;
  /** the suggested subtopic ("single" / "matched" only) */
  subtopicId: string | null;
  evidence: SubtopicEvidence | null;
}

/** the standard threshold (S-4 A) */
export const SUGGEST_MIN_SCORE = 1;
export const SUGGEST_MIN_LEAD = 1;
export const SUGGEST_MIN_RATIO = 1.5;
const EVIDENCE_MAX = 12;

const STOP = new Set(
  "the and for with from into that this which what their there these those about under over between using based type types other more than also each very most only such then when where who whom whose will would should could have has had been being are was were its not any all one two three four five find value number numbers question questions part parts basic simple problem problems concept concepts rules rule".split(" "),
);
// Hindi function words (the same list as the Step 0 matcher)
const HSTOP = new Set("के का की में है और से को पर एक यह वह भी या तो कि हैं था थे थी इस उस लिए द्वारा नहीं क्या कौन सा सी".split(" "));

export const normText = (s: string | null | undefined): string =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const stemWord = (w: string): string => (/^[a-z]+$/.test(w) && w.length >= 5 ? w.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") : w);

export const tokens = (s: string | null | undefined): string[] =>
  normText(s)
    .split(" ")
    .filter((w) => w && !STOP.has(w) && !HSTOP.has(w) && (/[^\x00-\x7f]/.test(w) ? w.length >= 2 : w.length >= 4) && !/^\d+$/.test(w))
    .map(stemWord);

interface Entry {
  id: string;
  phrases: string[];
  outlinePhrases: string[];
  keywords: Set<string>;
}
interface TopicModel {
  entries: Entry[];
  df: Map<string, number>;
  n: number;
}

/** one model per topic: its ACTIVE subtopics (the caller passes active ones only), ordered by id (deterministic) */
export function buildModels(subtopics: SubtopicVocab[]): Map<string, TopicModel> {
  const byTopic = new Map<string, SubtopicVocab[]>();
  for (const s of [...subtopics].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const list = byTopic.get(s.topicId) ?? [];
    list.push(s);
    byTopic.set(s.topicId, list);
  }
  const out = new Map<string, TopicModel>();
  for (const [topicId, list] of byTopic) {
    const entries: Entry[] = list.map((s) => ({
      id: s.id,
      phrases: [s.name, s.nameHi, ...s.aliases].filter((x): x is string => Boolean(x)).map(normText).filter((x) => x.length >= 3),
      outlinePhrases: s.outline.map(normText).filter((x) => x.split(" ").length <= 4 && x.length >= 4),
      keywords: new Set([...tokens(s.name), ...tokens(s.nameHi), ...s.aliases.flatMap(tokens), ...s.outline.flatMap(tokens)]),
    }));
    const df = new Map<string, number>();
    for (const e of entries) for (const w of e.keywords) df.set(w, (df.get(w) ?? 0) + 1);
    out.set(topicId, { entries, df, n: entries.length });
  }
  return out;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** the suggestion for ONE question (its topic's model; no model = a topic without subtopics → none) */
export function suggestFor(q: QuestionText, models: Map<string, TopicModel>): SubtopicSuggestion {
  const m = models.get(q.topicId);
  if (!m || m.n === 0) return { questionId: q.id, kind: "none", subtopicId: null, evidence: null };
  if (m.n === 1) {
    return { questionId: q.id, kind: "single", subtopicId: m.entries[0].id, evidence: { score: 0, runnerUp: null, phrases: [], keywords: [] } };
  }
  const text = ` ${normText([q.stem, q.options.join(" "), q.explanation ?? ""].join(" "))} `;
  const words = new Set(tokens(text));
  const scored = m.entries.map((e) => {
    let score = 0;
    const phrases: string[] = [];
    const keywords: string[] = [];
    for (const p of e.phrases) if (text.includes(` ${p} `)) { score += 3; phrases.push(p); }
    for (const p of e.outlinePhrases) if (text.includes(` ${p} `)) { score += 1.5; phrases.push(p); }
    for (const w of e.keywords) {
      const df = m.df.get(w) ?? 0;
      if (df < m.n && words.has(w)) { score += 1 / df; keywords.push(w); }
    }
    return { id: e.id, score, phrases, keywords };
  });
  // highest score first; ties by subtopic id (deterministic)
  scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const [a, b] = scored;
  const evidence: SubtopicEvidence = {
    score: round(a.score),
    runnerUp: round(b.score),
    phrases: [...new Set(a.phrases)].slice(0, EVIDENCE_MAX).map((x) => x.slice(0, 80)),
    keywords: [...new Set(a.keywords)].sort().slice(0, EVIDENCE_MAX).map((x) => x.slice(0, 40)),
  };
  if (a.score < SUGGEST_MIN_SCORE) return { questionId: q.id, kind: "none", subtopicId: null, evidence: null };
  if (a.score - b.score >= SUGGEST_MIN_LEAD && a.score >= SUGGEST_MIN_RATIO * b.score) return { questionId: q.id, kind: "matched", subtopicId: a.id, evidence };
  return { questionId: q.id, kind: "ambiguous", subtopicId: null, evidence: null };
}

export function suggestAll(questions: QuestionText[], subtopics: SubtopicVocab[]): SubtopicSuggestion[] {
  const models = buildModels(subtopics);
  return questions.map((q) => suggestFor(q, models));
}

export function countKinds(list: SubtopicSuggestion[]): Record<SuggestKind, number> {
  const c: Record<SuggestKind, number> = { single: 0, matched: 0, ambiguous: 0, none: 0 };
  for (const s of list) c[s.kind]++;
  return c;
}

/** the suggestion → its stored source (the table's CHECK): single → single_subtopic, matched → keyword; else nothing */
export function storedSource(kind: SuggestKind): "single_subtopic" | "keyword" | null {
  return kind === "single" ? "single_subtopic" : kind === "matched" ? "keyword" : null;
}
