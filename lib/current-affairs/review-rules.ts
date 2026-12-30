/**
 * CA-8.2 — Current Affairs › Review (owner-approved mockup "Current Affairs (review-first)", tab "Admin review").
 * The pure rules of the fast review screen: no I/O, no React. Used by the queue read (server), the drawer (client) and
 * gated by scripts/test_ca8_2.cjs.
 *
 *   - three human checks, all required (ticked on screen; key A ticks them, recorded as key_A);
 *   - the event date must be confirmed: it never defaults to the feed date (a machine draft starts empty);
 *   - Tier 4 sources can never be the only source (approve blocked; the server refuses it too);
 *   - the automatic checks (schema, links safe, source tier, category mapped, similar story) as chips: the first four
 *     block approve when they fail, a similar story only warns (the reviewer rejects the duplicate);
 *   - nothing here can publish: approve goes through the existing submit + approve calls; publish stays the studio's
 *     existing compile + publish step.
 */
import type {
  CurrentAffairsCategory,
  CurrentAffairsImportanceTier,
  CurrentAffairsSourceTier,
} from "@/types/current-affairs";

/** The 12 canonical categories with their labels (the same words as the student pages). */
export const CA_REVIEW_CATEGORY_LABEL: Record<CurrentAffairsCategory, string> = {
  NATIONAL: "National",
  INTERNATIONAL: "International",
  ECONOMY: "Economy",
  DEFENCE: "Defence",
  SCIENCE_TECH: "Science & Tech",
  ENVIRONMENT: "Environment",
  GOVT_SCHEMES: "Govt schemes",
  SPORTS: "Sports",
  AWARDS_HONOURS: "Awards",
  PERSONS_IN_NEWS: "Persons in news",
  IMPORTANT_DAYS: "Important days",
  STATE_SPECIFIC: "State-specific",
};
export const CA_REVIEW_CATEGORIES = Object.keys(CA_REVIEW_CATEGORY_LABEL) as CurrentAffairsCategory[];
export const isCaCategory = (c: unknown): c is CurrentAffairsCategory => typeof c === "string" && c in CA_REVIEW_CATEGORY_LABEL;
export const categoryLabel = (c: string) => (CA_REVIEW_CATEGORY_LABEL as Record<string, string>)[c] ?? "Unknown category";

export const CA_IMPORTANCE: Array<{ key: CurrentAffairsImportanceTier; label: string }> = [
  { key: "CRITICAL", label: "Critical" },
  { key: "HIGH", label: "High" },
  { key: "MEDIUM", label: "Medium" },
  { key: "LOW", label: "Low" },
];
export const importanceLabel = (k: string) => CA_IMPORTANCE.find((i) => i.key === k)?.label ?? "Medium";

export const TIER_LABEL: Record<CurrentAffairsSourceTier, string> = {
  TIER_1: "Tier 1 (official)",
  TIER_2: "Tier 2",
  TIER_3: "Tier 3 (media)",
  TIER_4: "Tier 4 (blog / coaching)",
};
export const tierNumber = (t: string) => (/^TIER_([1-4])$/.exec(t) ? Number(t.slice(5)) : 0);

// ------------------------------------------------------------------------------------------------- the 3 checks
export type CaReviewCheckId = "facts_match_official" | "date_category_right" | "own_words";
export const CA_REVIEW_CHECKS: Array<{ id: CaReviewCheckId; label: string }> = [
  { id: "facts_match_official", label: "Facts match the official source" },
  { id: "date_category_right", label: "Event date and category right" },
  { id: "own_words", label: "Written in our words, no copied text" },
];
export type CaReviewChecklist = Record<CaReviewCheckId, boolean>;
export const allChecksTicked = (c: Partial<CaReviewChecklist> | null | undefined) => !!c && CA_REVIEW_CHECKS.every((x) => c[x.id] === true);
export const tickAllChecks = (): CaReviewChecklist => Object.fromEntries(CA_REVIEW_CHECKS.map((x) => [x.id, true])) as CaReviewChecklist;

// -------------------------------------------------------------------------------------------------- event date
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const IST_MS = 330 * 60 * 1000;
/** today's calendar day in India (YYYY-MM-DD) */
export const istToday = (nowMs: number = Date.now()) => new Date(nowMs + IST_MS).toISOString().slice(0, 10);

/** a real calendar day, not in the future (India time), not before 2000 */
export function isValidEventDate(v: unknown, nowMs: number = Date.now()): v is string {
  if (typeof v !== "string" || !DAY_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return false;
  return v >= "2000-01-01" && v <= istToday(nowMs);
}

/**
 * The event date the drawer starts with. A machine draft's stored date is the FEED date: it is never used as a
 * default (the reviewer types the real event date). A staff-written draft keeps the date a person chose.
 */
export const initialEventDate = (storedDate: string, isMachine: boolean) => (isMachine ? "" : storedDate);

// ------------------------------------------------------------------------------------------------------ sources
export type ReviewSource = { title: string; publisher: string; url: string; tier: CurrentAffairsSourceTier | string; citationContext?: string | null };

/** Tier 4 can never be the only kind of source: at least one Tier 1–3 source is needed (no sources = blocked too) */
export const hasAuthoritativeSource = (sources: ReadonlyArray<Pick<ReviewSource, "tier">>) => sources.some((s) => [1, 2, 3].includes(tierNumber(String(s.tier))));
export const tier4Only = (sources: ReadonlyArray<Pick<ReviewSource, "tier">>) => !hasAuthoritativeSource(sources);
/** the best (lowest) tier number among the sources, 0 when there is none */
export const bestTier = (sources: ReadonlyArray<Pick<ReviewSource, "tier">>) => sources.map((s) => tierNumber(String(s.tier))).filter((n) => n > 0).sort()[0] ?? 0;

const FORBIDDEN_HOSTS = ["example.com", "localhost", "127.0.0.1", "test.com", "placeholder.com", "sample.gov", "fake.in"];
/** https, a parseable URL, no placeholder / local host, no credentials in it (the same hosts gate 3 refuses) */
export function isSafeLink(url: unknown): boolean {
  if (typeof url !== "string") return false;
  const raw = url.trim();
  if (!/^https:\/\//i.test(raw)) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password) return false;
    return !FORBIDDEN_HOSTS.some((h) => u.hostname.toLowerCase().includes(h));
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ similar story
const STOP = new Set(["the", "a", "an", "of", "in", "on", "to", "for", "and", "at", "by", "with", "from", "is", "its", "as", "new"]);
export const headlineWords = (h: string) =>
  new Set(
    String(h || "")
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f%.]+/g, " ")
      .split(/\s+/)
      .map((w) => w.replace(/\.+$/, ""))
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
/** the words two headlines share, and that count over the shorter headline's word count (0..1) */
export function headlineOverlap(a: string, b: string): { shared: number; overlap: number } {
  const x = headlineWords(a);
  const y = headlineWords(b);
  if (!x.size || !y.size) return { shared: 0, overlap: 0 };
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return { shared, overlap: shared / Math.min(x.size, y.size) };
}
/** similar = at least 3 shared words AND at least 60 % of the shorter headline */
export const SIMILAR_MIN_SHARED = 3;
export const SIMILAR_MIN_OVERLAP = 0.6;
export const SIMILAR_WINDOW_DAYS = 3;
const dayNum = (d: string) => Math.round(Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) / 86400000);

export type SimilarStory = { id: string; headline: string; newsDate: string; status: string };
/**
 * The most similar OTHER story within ±3 days (any status but archived), or null. A warning only: the anti-duplicate
 * gate (exact duplicates) already refused the copies; this is for the same event written differently.
 */
export function findSimilar(me: { id: string; headline: string; newsDate: string }, others: ReadonlyArray<SimilarStory>): (SimilarStory & { overlap: number }) | null {
  let best: (SimilarStory & { overlap: number }) | null = null;
  for (const o of others) {
    if (o.id === me.id || o.status === "ARCHIVED") continue;
    if (Math.abs(dayNum(o.newsDate) - dayNum(me.newsDate)) > SIMILAR_WINDOW_DAYS) continue;
    const { shared, overlap } = headlineOverlap(me.headline, o.headline);
    if (shared >= SIMILAR_MIN_SHARED && overlap >= SIMILAR_MIN_OVERLAP && (!best || overlap > best.overlap)) best = { ...o, overlap };
  }
  return best;
}

// --------------------------------------------------------------------------------------------- automatic checks
export type CaAutoCheckId = "schema" | "links_safe" | "source_tier" | "category_mapped" | "similar_story";
export type CaAutoCheck = { id: CaAutoCheckId; ok: boolean; blocking: boolean; label: string; reason?: string };

export type ReviewDraft = {
  headline: string;
  summaryMd: string;
  keyTakeaways: string[];
  importantFacts: string[];
  category: string;
  sources: ReviewSource[];
};

/** gate 1's own limits (services/current-affairs-validation.service.ts): headline 10–300, summary ≥ 50, ≥ 1 point ≥ 5 */
export function schemaProblem(d: ReviewDraft): string | null {
  const h = d.headline.trim();
  if (h.length < 10 || h.length > 300) return "Headline must be 10 to 300 characters.";
  if (d.summaryMd.trim().length < 50) return "Summary must be at least 50 characters.";
  const points = d.keyTakeaways.map((t) => t.trim()).filter(Boolean);
  if (points.length === 0) return "At least one key point is needed.";
  if (points.some((t) => t.length < 5)) return "Each key point needs at least 5 characters.";
  if (d.sources.length === 0) return "At least one source is needed.";
  if (d.sources.some((s) => !String(s.title || "").trim() || !String(s.publisher || "").trim())) return "Every source needs a title and a publisher.";
  return null;
}

export function autoChecks(d: ReviewDraft, similar: SimilarStory | null): CaAutoCheck[] {
  const schema = schemaProblem(d);
  const badLinks = d.sources.filter((s) => !isSafeLink(s.url)).length;
  const best = bestTier(d.sources);
  return [
    { id: "schema", ok: !schema, blocking: true, label: "Schema", reason: schema ?? undefined },
    { id: "links_safe", ok: badLinks === 0 && d.sources.length > 0, blocking: true, label: "Links safe", reason: badLinks ? `${badLinks} link${badLinks === 1 ? " is" : "s are"} not a safe https address` : d.sources.length ? undefined : "No source link" },
    tier4Only(d.sources)
      ? { id: "source_tier", ok: false, blocking: true, label: "Source tier", reason: d.sources.length ? "Tier 4 only: add a Tier 1–3 source" : "No source" }
      : { id: "source_tier", ok: true, blocking: true, label: `Source Tier ${best}` },
    isCaCategory(d.category)
      ? { id: "category_mapped", ok: true, blocking: true, label: "Category mapped" }
      : { id: "category_mapped", ok: false, blocking: true, label: "Category mapped", reason: "Pick one of the 12 categories" },
    similar
      ? { id: "similar_story", ok: false, blocking: false, label: "Similar story", reason: fmtDay(similar.newsDate) }
      : { id: "similar_story", ok: true, blocking: false, label: "No similar story" },
  ];
}

export const fmtDay = (iso: string) => {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "–" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
};

// ------------------------------------------------------------------------------------------------- approve gate
export type ApproveInput = {
  status: string;
  canApprove: boolean;
  checks: Partial<CaReviewChecklist>;
  eventDate: string;
  draft: ReviewDraft;
  similar: SimilarStory | null;
  nowMs?: number;
};
/**
 * Every reason Approve is blocked right now, in the order they show (empty = Approve may run). The server checks its
 * own rules again (status, permission, Tier 1–3 source); this list is what the screen enforces before any call.
 */
export function approveBlockers(i: ApproveInput): string[] {
  const out: string[] = [];
  if (!i.canApprove) out.push("You can review but not approve (needs the publish permission).");
  if (i.status !== "DRAFT" && i.status !== "IN_REVIEW") out.push("Only drafts and stories in review can be approved here.");
  for (const c of autoChecks(i.draft, i.similar)) if (!c.ok && c.blocking) out.push(c.id === "source_tier" ? "Tier 4 sources can never be the only source." : `${c.label}: ${c.reason ?? "failed"}.`);
  if (!isValidEventDate(i.eventDate, i.nowMs)) out.push("Confirm the event date (it never defaults to the feed date).");
  if (!allChecksTicked(i.checks)) out.push("Tick your 3 checks.");
  return out;
}
export const canApproveNow = (i: ApproveInput) => approveBlockers(i).length === 0;

// ------------------------------------------------------------------------------------------- the save payload
export type ReviewDetailForSave = {
  slug: string;
  newsDate: string;
  importanceTier: string;
  examRelevanceNotes: Record<string, { focus?: string; weight?: string }>;
  taxonomyMappings: Array<{ taxonomyNodeId: string; isPrimary: boolean; relevanceScore: number }>;
  examMappings: Array<{ examId: string; relevanceWeight: string; isHighYield: boolean }>;
  learningMappings: Array<{ learningDocumentId: string }>;
  questionMappings: Array<{ questionId: string; displayOrder: number }>;
};
export type ReviewEdits = ReviewDraft & { eventDate: string; importanceTier: string; examWeights: Record<string, string> };

/**
 * The FULL payload of the existing PUT save: the reviewer's fields plus every existing mapping, kept as it is (the
 * save deletes and re-inserts all four mapping tables from the payload — a missing list would wipe them, as the old
 * studio drawer does with taxonomyMappings: []).
 */
export function buildSavePayload(detail: ReviewDetailForSave, e: ReviewEdits) {
  const weight = (w: unknown) => (["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(String(w)) ? String(w) : "MEDIUM");
  return {
    headline: e.headline.trim(),
    slug: detail.slug,
    newsDate: e.eventDate,
    category: e.category,
    importanceTier: CA_IMPORTANCE.some((x) => x.key === e.importanceTier) ? e.importanceTier : "MEDIUM",
    summaryMd: e.summaryMd.trim(),
    keyTakeaways: e.keyTakeaways.map((t) => t.trim()).filter(Boolean),
    importantFacts: e.importantFacts.map((f) => f.trim()).filter(Boolean),
    examRelevanceNotes: detail.examRelevanceNotes || {},
    sources: e.sources
      .map((s) => ({ title: String(s.title || "").trim(), publisher: String(s.publisher || "").trim(), url: String(s.url || "").trim(), tier: s.tier, ...(s.citationContext ? { citationContext: String(s.citationContext) } : {}) }))
      .filter((s) => s.url || s.title),
    taxonomyMappings: detail.taxonomyMappings.map((t) => ({ taxonomyNodeId: t.taxonomyNodeId, isPrimary: !!t.isPrimary, relevanceScore: t.relevanceScore || 1 })),
    examMappings: detail.examMappings.map((m) => ({ examId: m.examId, relevanceWeight: weight(e.examWeights[m.examId] ?? m.relevanceWeight), isHighYield: !!m.isHighYield })),
    learningMappings: detail.learningMappings.map((l, n) => ({ learningDocumentId: l.learningDocumentId, displayOrder: n + 1 })),
    questionMappings: detail.questionMappings.map((q) => ({ questionId: q.questionId, displayOrder: q.displayOrder || 1 })),
  };
}

/** did the reviewer change anything the save would write (then the save runs before submit / approve) */
export function needsSave(stored: ReviewEdits, now: ReviewEdits): boolean {
  const norm = (e: ReviewEdits) =>
    JSON.stringify([
      e.headline.trim(),
      e.summaryMd.trim(),
      e.keyTakeaways.map((t) => t.trim()).filter(Boolean),
      e.importantFacts.map((t) => t.trim()).filter(Boolean),
      e.category,
      e.importanceTier,
      e.eventDate,
      e.sources.map((s) => [String(s.title).trim(), String(s.publisher).trim(), String(s.url).trim(), s.tier]),
      Object.entries(e.examWeights).sort(),
    ]);
  return norm(stored) !== norm(now);
}

/** what the reviewer did, for the existing approve's audit row (no content, ids and flags only) */
export type CaReviewRecord = { checks: CaReviewChecklist; eventDateConfirmed: boolean; via: "button" | "key_A"; screen: "ca_review" };
export function reviewRecord(checks: Partial<CaReviewChecklist>, eventDateConfirmed: boolean, via: "button" | "key_A"): CaReviewRecord {
  return { checks: Object.fromEntries(CA_REVIEW_CHECKS.map((x) => [x.id, checks[x.id] === true])) as CaReviewChecklist, eventDateConfirmed, via, screen: "ca_review" };
}
/** the server's reading of a review record from a request body: only known keys, only booleans */
export function parseReviewRecord(v: unknown): CaReviewRecord | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const c = (r.checks && typeof r.checks === "object" ? r.checks : {}) as Record<string, unknown>;
  return {
    checks: Object.fromEntries(CA_REVIEW_CHECKS.map((x) => [x.id, c[x.id] === true])) as CaReviewChecklist,
    eventDateConfirmed: r.eventDateConfirmed === true,
    via: r.via === "key_A" ? "key_A" : "button",
    screen: "ca_review",
  };
}
