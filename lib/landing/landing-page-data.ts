import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { createPublicServerSupabaseClient } from "@/lib/supabase/server";
import { loadHindiAvailability } from "@/lib/landing/hindi-content";
import { hindiClaimLive } from "@/lib/landing/hindi-claim";
import { getSignupAvailability } from "@/lib/auth/signup-availability";
import { examShortName, type LandingFacts } from "@/lib/landing/landing-copy";
import { courseFromOutline } from "@/lib/learning/course-view";
import { COMING_SOON_EXAMS } from "@/content/public-pages";
import { constructMetadata } from "@/lib/seo/metadata";
import { siteConfig } from "@/config/site";
import { DEFAULT_SHARE } from "@/content/share";
import type { LandingCopy } from "@/content/landing-page/types";
import type { CategoryState } from "@/components/landing-v1/landing-page";

/**
 * LANDING-1 data + metadata for "/" and "/hi". PERF-HOME-1: both pages are ISR (cached HTML, the same for every
 * visitor) — this reads NO cookie and NO request header: only public rows through the cookie-free PUBLIC client
 * (RLS: active, non-internal categories; active exams), cached 5 min under the tag "categories" (dropped at once by
 * lib/cache/revalidate-public.ts on every admin write to categories / exams).
 * Owner L3: a category card is a link only while the category has ≥ 1 live exam; a chip shows only for an exam that
 * is live. A failed read is retried once; if it still fails → every card "Coming soon" and no chip (never an invented
 * link), and nothing is cached by unstable_cache (the next request tries again).
 * Owner round 3: FAQ 1 names the live exams (their titles); the Hindi lines follow the PUBLISHED Hindi content
 * (lib/landing/hindi-content.ts: the public client + the public read function fn_public_hindi_question_count, migration
 * 145); the start action follows the cached sign-up setting (lib/auth/signup-availability.ts: the public auth settings
 * endpoint with the anon key, cached 60 s). Never the service role; no cookie, no header.
 */
export interface LandingLiveData {
  categories: CategoryState;
  liveExamSlugs: string[];
  liveExamNames: string[];
  /** LANDING-1.1: per live category, its live exams' short names ("CGL") — the card subtitle is built from these */
  liveShortNames: Record<string, string[]>;
  /** LANDING-1.1: the category also has exams that are not live yet (the same COMING_SOON_EXAMS list the category
   *  page shows) → " · more coming" */
  moreComing: Record<string, boolean>;
  /** LIVE-GREEN-1 3b (owner): ≥ 1 PUBLISHED current-affairs article — the same count query as lib/landing/landing-data.ts
   *  (bounded by the same timeout); a failed count = false (the claim fails closed), never a failed page */
  currentAffairsLive: boolean;
  /** LANDING-MOCKS-CLAIM (owner E4): ≥ 1 public mock of a live exam (fn_public_mock_counts: published, static, active
   *  template, no QA fixture) — a failed read = false (the "Free mock tests…" claim fails closed) */
  mocksLive: boolean;
}

async function readOnce(): Promise<LandingLiveData | null> {
  const sb = createPublicServerSupabaseClient();
  const timed = <T>(p: PromiseLike<T>): Promise<T | null> =>
    Promise.race([Promise.resolve(p), new Promise<null>((r) => setTimeout(() => r(null), 8000))]).catch(() => null);
  const [cats, exams, ca, mocks] = await Promise.all([
    timed(sb.from("exam_categories").select("id, slug, name, is_active, is_internal")),
    timed(sb.from("exams").select("id, slug, title, category_id").eq("is_active", true).order("title")),
    timed(sb.from("current_affairs_articles").select("id", { count: "exact", head: true }).eq("status", "PUBLISHED")),
    // LANDING-MOCKS-CLAIM (owner E4): the narrow public mock count (145; numbers only, no QA fixtures)
    timed(sb.rpc("fn_public_mock_counts")),
  ]);
  const currentAffairsLive = !!ca && !ca.error && typeof ca.count === "number" && ca.count > 0;
  if (!cats || cats.error || !cats.data || !exams || exams.error || !exams.data) return null;
  const count = new Map<string, number>();
  for (const e of exams.data) if (e.category_id) count.set(e.category_id, (count.get(e.category_id) ?? 0) + 1);
  const categories: CategoryState = {};
  const liveShortNames: Record<string, string[]> = {};
  const moreComing: Record<string, boolean> = {};
  for (const c of cats.data) {
    if (!c.is_active || c.is_internal) continue;
    categories[c.slug] = (count.get(c.id) ?? 0) > 0;
    const live = exams.data.filter((e) => e.category_id === c.id && typeof e.title === "string");
    liveShortNames[c.slug] = live.map((e) => examShortName(e.title as string, c.name ?? ""));
    moreComing[c.slug] = COMING_SOON_EXAMS.some((x) => x.category === c.slug && !live.some((e) => e.slug === x.slug));
  }
  return {
    categories,
    liveShortNames,
    moreComing,
    liveExamSlugs: exams.data.map((e) => e.slug).filter((x): x is string => typeof x === "string"),
    liveExamNames: exams.data.map((e) => e.title).filter((x): x is string => typeof x === "string" && x.trim().length > 0),
    currentAffairsLive,
    mocksLive: mocksLiveFor(mocks, exams.data.map((e) => e.id)),
  };
}

/** LANDING-MOCKS-CLAIM: ≥ 1 published public mock of a live exam; an error, a timeout or malformed rows → false */
function mocksLiveFor(res: { data: unknown; error: unknown } | null, liveExamIds: unknown[]): boolean {
  if (!res || res.error || !Array.isArray(res.data)) return false;
  const live = new Set(liveExamIds.filter((x): x is string => typeof x === "string"));
  return res.data.some((r) => !!r && typeof r === "object" && live.has((r as { exam_id?: unknown }).exam_id as string)
    && typeof (r as { published_mocks?: unknown }).published_mocks === "number" && ((r as { published_mocks: number }).published_mocks > 0));
}

const readLandingLiveCached = unstable_cache(
  async (): Promise<LandingLiveData> => {
    const r = (await readOnce()) ?? (await readOnce());
    if (!r) throw new Error("landing read failed"); // not cached
    return r;
  },
  ["landing-v1-live", "v4"], // LIVE-GREEN-1 3b: + currentAffairsLive; LANDING-MOCKS-CLAIM: + mocksLive
  { tags: ["categories"], revalidate: 300 },
);

export function loadLandingLiveData(): Promise<LandingLiveData> {
  return readLandingLiveCached().catch(() => ({ categories: {}, liveExamSlugs: [], liveExamNames: [], liveShortNames: {}, moreComing: {}, currentAffairsLive: false, mocksLive: false }));
}

/** Everything the landing page shows that depends on data: categories, chips, live exam names, Hindi, sign-up. */
export async function loadLandingFacts(): Promise<{ live: LandingLiveData; facts: LandingFacts }> {
  const [live, hindi, signup] = await Promise.all([
    loadLandingLiveData(),
    loadHindiAvailability(),
    getSignupAvailability().catch(() => "unknown" as const),
  ]);
  const hindiLive = hindiClaimLive(hindi); // HINDI-CLAIM-1: ≥ HINDI_CLAIM_MIN_LESSONS published Hindi lessons; questions alone never
  return { live, facts: { liveExamNames: live.liveExamNames, hindiLive, signupOpen: signup !== "closed", currentAffairsLive: live.currentAffairsLive === true, mocksLive: live.mocksLive === true } };
}

/**
 * LANDING-2 §2.3 / §2.5: live counts for the featured (first live) exam, from PUBLIC reads only (anon client; the
 * service-role exception is lib/landing/public-stats.server.ts alone): full mocks = fn_public_exam_mocks rows with
 * test_type "full_length" (published, non-dynamic, active, no QA fixture; LIMIT 60 → a full page is "unknown"); lessons
 * = the exam course outline's lessons minus test content (learning_documents.is_test_content, anon-readable). Each count
 * is null when it cannot be read exactly (→ hidden). Bounded (8 s per read), retried once, cached 5 min (tag "learn").
 */
export interface LandingNumbers {
  examSlug: string;
  /** the exam's display title ("SSC CGL"); null when the exam row is missing */
  title: string | null;
  fullMocks: number | null;
  lessons: number | null;
  /** the exam guide pages that are PUBLISHED (exam_knowledge_documents, anon-readable, as the sitemap lists them) —
   *  the star card's tags link only to these; a failed read → [] (no tag, never a guessed link) */
  modules: Array<{ key: LandingModuleKey; href: string }>;
}

export type LandingModuleKey = "syllabus" | "pattern" | "cutoffs";
/** tag → the module keys that serve it, in preference order (slug = key lower-cased, "_" → "-": ExamModuleRegistry) */
const LANDING_MODULES: Array<{ key: LandingModuleKey; modules: string[] }> = [
  { key: "syllabus", modules: ["SYLLABUS", "SYLLABUS_OVERVIEW"] },
  { key: "pattern", modules: ["EXAM_PATTERN"] },
  { key: "cutoffs", modules: ["CUTOFF", "CUTOFF_TRENDS"] },
];
const moduleSlug = (key: string) => key.toLowerCase().replace(/_/g, "-");

async function readNumbersOnce(examSlug: string): Promise<LandingNumbers | null> {
  const sb = createPublicServerSupabaseClient();
  const timed = <T>(p: PromiseLike<T>): Promise<T | null> =>
    Promise.race([Promise.resolve(p), new Promise<null>((r) => setTimeout(() => r(null), 8000))]).catch(() => null);
  const exam = await timed(sb.from("exams").select("id, slug, title").eq("slug", examSlug).eq("is_active", true).maybeSingle());
  if (!exam || exam.error) return null; // a failed read → retried, never "0"
  if (!exam.data) return { examSlug, title: null, fullMocks: null, lessons: null, modules: [] };
  const [mocks, outline, docs] = await Promise.all([
    timed(sb.rpc("fn_public_exam_mocks", { p_exam_id: exam.data.id })),
    timed(sb.rpc("fn_exam_course_outline", { p_exam_id: exam.data.id, p_language: "en" })),
    timed(
      sb
        .from("exam_knowledge_documents")
        .select("module_key")
        .eq("exam_id", exam.data.id)
        .eq("status", "PUBLISHED")
        .not("current_published_version_id", "is", null),
    ),
  ]);
  const published = new Set(docs && !docs.error && Array.isArray(docs.data) ? docs.data.map((d) => String(d.module_key)) : []);
  const modules = LANDING_MODULES.flatMap((m) => {
    const hit = m.modules.find((k) => published.has(k));
    return hit ? [{ key: m.key, href: `/exams/${exam.data!.slug}/${moduleSlug(hit)}` }] : [];
  });
  const mockRows = mocks && !mocks.error && Array.isArray(mocks.data) ? (mocks.data as Array<{ test_type?: string }>) : null;
  const fullMocks = mockRows && mockRows.length < 60 ? mockRows.filter((m) => m.test_type === "full_length").length : null;
  let lessons: number | null = null;
  if (outline && !outline.error && outline.data) {
    const docIds = [...new Set(courseFromOutline(outline.data, { slug: exam.data.slug, title: exam.data.title ?? "" }, "en").chapters.flatMap((c) => c.lessons.map((l) => l.documentId)))];
    if (docIds.length === 0) lessons = 0;
    else {
      const docs = await timed(sb.from("learning_documents").select("id, is_test_content").in("id", docIds));
      if (docs && !docs.error && Array.isArray(docs.data) && docs.data.length === docIds.length) lessons = docs.data.filter((d) => d.is_test_content !== true).length;
    }
  }
  return { examSlug, title: typeof exam.data.title === "string" && exam.data.title.trim() ? exam.data.title.trim() : null, fullMocks, lessons, modules };
}

const readNumbersCached = (examSlug: string) =>
  unstable_cache(
    async (): Promise<LandingNumbers> => {
      const r = (await readNumbersOnce(examSlug)) ?? (await readNumbersOnce(examSlug));
      if (!r) throw new Error("landing numbers read failed"); // not cached
      return r;
    },
    ["landing-v2-numbers", "v2", examSlug],
    { tags: ["learn", "categories"], revalidate: 300 },
  )();

export function loadLandingNumbers(examSlug: string | null): Promise<LandingNumbers | null> {
  if (!examSlug) return Promise.resolve(null);
  return readNumbersCached(examSlug).catch(() => null);
}

/** Canonical + hreflang (owner L1): en → "/", hi → "/hi", x-default → "/". */
export function landingMetadata(t: LandingCopy): Metadata {
  const path = t.lang === "hi" ? "/hi" : "/";
  const base = constructMetadata({ description: t.meta.description, canonicalUrl: t.lang === "hi" ? "/hi" : "" });
  const abs = (p: string) => `${siteConfig.url}${p === "/" ? "" : p}`;
  // OG-IMAGE-1: the English home shares the default share text (it goes with the default image); /hi keeps its own
  const share = t.lang === "hi" ? t.meta : { title: DEFAULT_SHARE.title, description: siteConfig.description };
  return {
    ...base,
    title: { absolute: t.meta.title },
    alternates: {
      canonical: abs(path),
      languages: { en: abs("/"), hi: abs("/hi"), "x-default": abs("/") },
    },
    openGraph: { ...base.openGraph, title: share.title, description: share.description, url: abs(path), locale: t.lang === "hi" ? "hi_IN" : "en_IN" },
    twitter: { ...base.twitter, title: share.title, description: share.description },
  };
}

/** The FAQ JSON-LD = exactly the visible FAQ of that language. */
export function landingFaqJsonLd(t: LandingCopy): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: t.lang,
    mainEntity: t.faq.items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}
