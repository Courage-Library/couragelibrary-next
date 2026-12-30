import "server-only";

/**
 * CA-8.3 — the student Current Affairs reads (dashboard card, day page, story page). Published content only, from our
 * own PostgreSQL through the public (anon) client with RLS — never the feed, never the service role.
 *
 * Unlike the CA-5 service these reads never swallow an error: every result says ok / empty (or missing) / error, so a
 * failed read is shown as "Couldn't load stories", never as "Nothing published" (owner mockup, Empty / error states).
 * Every row passes isRenderableStory (article PUBLISHED + pointer + pointed-to version PUBLISHED) before it is used;
 * a revision in progress (a DRAFT version of a published article) is never read — only the published version pointer.
 * No new database function: the day's quiz id comes from CurrentAffairsService (its existing public rpc).
 */
import { createPublicServerSupabaseClient } from "@/lib/supabase/server";
import { CurrentAffairsService } from "@/services/current-affairs.service";
import { asStringList, isDay, isRenderableStory, lastDayOfMonth, readState, type ReadState } from "@/lib/current-affairs/student-view";
import type { CurrentAffairsCategory, CurrentAffairsSourceTier } from "@/types/current-affairs";

export type CaStoryListItem = {
  id: string;
  slug: string;
  newsDate: string;
  category: CurrentAffairsCategory;
  headline: string;
  keyPoints: string[];
  summaryMd: string;
  exams: string[];
};

export type CaStorySource = { title: string; publisher: string; url: string; tier: CurrentAffairsSourceTier };

export type CaStoryDetail = CaStoryListItem & {
  versionNumber: number;
  /** first publication: the earliest PUBLISHED version of this article */
  firstPublishedAt: string | null;
  /** the current published version (a correction is a new version → a later date) */
  publishedAt: string | null;
  keyFacts: string[];
  sources: CaStorySource[];
  lessons: Array<{ title: string; slug: string }>;
  questionCount: number;
};

export type CaDayResult = { state: ReadState; date: string; stories: CaStoryListItem[]; quizMockId: string | null };
export type CaStoryResult = { state: "ok"; story: CaStoryDetail } | { state: "missing" } | { state: "error" };
export type CaDaysResult = { ok: boolean; days: Set<string> };

const PAGE = 1000;
const MAX_PAGES = 5;

const LIST_SELECT =
  "id, slug, status, news_date, category, importance_tier, created_at, published_version_id, published_version:current_affairs_article_versions!fk_ca_articles_published_version(status, headline, summary_md, key_takeaways), current_affairs_exam_mappings(exams(title))";

const DETAIL_SELECT =
  "id, slug, status, news_date, category, published_version_id, published_at, published_version:current_affairs_article_versions!fk_ca_articles_published_version(id, status, version_number, headline, summary_md, key_takeaways, important_facts, published_at, current_affairs_sources(title, publisher, url, tier)), current_affairs_exam_mappings(exams(title)), current_affairs_learning_mappings(display_order, learning_documents!inner(canonical_slug, status, learning_units(title))), current_affairs_question_mappings(count)";

// ------------------------------------------------------------------------------------------------ row parsing (no casts)
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const one = (v: unknown): Obj | null => (Array.isArray(v) ? (isObj(v[0]) ? v[0] : null) : isObj(v) ? v : null);
const many = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : isObj(v) ? [v] : []);
const CATEGORIES = new Set<string>(["NATIONAL", "INTERNATIONAL", "ECONOMY", "DEFENCE", "SCIENCE_TECH", "ENVIRONMENT", "GOVT_SCHEMES", "SPORTS", "AWARDS_HONOURS", "PERSONS_IN_NEWS", "IMPORTANT_DAYS", "STATE_SPECIFIC"]);
const TIERS = new Set<string>(["TIER_1", "TIER_2", "TIER_3", "TIER_4"]);
const isCategory = (v: string): v is CurrentAffairsCategory => CATEGORIES.has(v);
const isTier = (v: string): v is CurrentAffairsSourceTier => TIERS.has(v);
const TIER_ORDER: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

function isolationOf(row: Obj) {
  const v = one(row.published_version);
  return {
    status: typeof row.status === "string" ? row.status : null,
    published_version_id: typeof row.published_version_id === "string" ? row.published_version_id : null,
    slug: typeof row.slug === "string" ? row.slug : null,
    published_version: v ? { status: typeof v.status === "string" ? v.status : null } : null,
  };
}

function examTitles(row: Obj): string[] {
  const titles = many(row.current_affairs_exam_mappings)
    .map((m) => str(one(m.exams)?.title).trim())
    .filter(Boolean);
  return [...new Set(titles)];
}

/** A list row → a story, or null when it fails the isolation rule or has no headline. */
export function toListItem(row: unknown): CaStoryListItem | null {
  if (!isObj(row) || !isRenderableStory(isolationOf(row))) return null;
  const v = one(row.published_version);
  const category = str(row.category);
  const headline = str(v?.headline).trim();
  const newsDate = str(row.news_date).slice(0, 10);
  if (!v || !headline || !isCategory(category) || !isDay(newsDate)) return null;
  return {
    id: str(row.id),
    slug: str(row.slug).trim(),
    newsDate,
    category,
    headline,
    keyPoints: asStringList(v.key_takeaways),
    summaryMd: str(v.summary_md),
    exams: examTitles(row),
  };
}

export function toDetail(row: unknown, firstPublishedAt: string | null): CaStoryDetail | null {
  const base = toListItem(row);
  if (!base || !isObj(row)) return null;
  const v = one(row.published_version);
  if (!v) return null;
  const sources = many(v.current_affairs_sources)
    .map((s) => ({ title: str(s.title).trim(), publisher: str(s.publisher).trim(), url: str(s.url).trim(), tier: str(s.tier) }))
    .filter((s): s is CaStorySource => Boolean(s.publisher || s.title) && /^https:\/\//i.test(s.url) && isTier(s.tier))
    .sort((a, b) => a.tier.localeCompare(b.tier));
  const lessons = many(row.current_affairs_learning_mappings)
    .map((m) => ({ order: Number(m.display_order) || 0, doc: one(m.learning_documents) }))
    .filter((m) => m.doc && str(m.doc.status) === "PUBLISHED" && str(m.doc.canonical_slug))
    .sort((a, b) => a.order - b.order)
    .map((m) => ({ title: str(one(m.doc?.learning_units)?.title).trim() || "Lesson", slug: str(m.doc?.canonical_slug) }));
  const qc = one(row.current_affairs_question_mappings);
  const publishedAt = str(v.published_at) || str(row.published_at) || null;
  return {
    ...base,
    versionNumber: Number(v.version_number) || 1,
    firstPublishedAt: firstPublishedAt && publishedAt && firstPublishedAt < publishedAt ? firstPublishedAt : publishedAt,
    publishedAt,
    keyFacts: asStringList(v.important_facts),
    sources,
    lessons,
    questionCount: Number(qc?.count) || 0,
  };
}

/** Stable order: importance (critical first), then newest created. */
function sortStories(rows: Obj[]): Obj[] {
  return rows.slice().sort((a, b) => (TIER_ORDER[str(a.importance_tier)] ?? 9) - (TIER_ORDER[str(b.importance_tier)] ?? 9) || str(b.created_at).localeCompare(str(a.created_at)));
}

// ------------------------------------------------------------------------------------------------ reads
export const CurrentAffairsStudentService = {
  /** One day's published stories + whether its Daily 10Q quiz is published. A failed read → state "error". */
  async readDay(date: string): Promise<CaDayResult> {
    if (!isDay(date)) return { state: "empty", date, stories: [], quizMockId: null };
    try {
      const sb = createPublicServerSupabaseClient();
      const { data, error } = await sb
        .from("current_affairs_articles")
        .select(LIST_SELECT)
        .eq("news_date", date)
        .eq("status", "PUBLISHED")
        .not("published_version_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(PAGE);
      if (error || !Array.isArray(data)) return { state: "error", date, stories: [], quizMockId: null };
      const rows: unknown[] = data;
      const stories = sortStories(rows.filter(isObj))
        .map(toListItem)
        .filter((s): s is CaStoryListItem => s !== null && s.newsDate === date);
      const quizMockId = stories.length > 0 ? await CurrentAffairsService.getPublishedDailyQuizMockId(date) : null;
      return { state: readState(false, stories.length), date, stories, quizMockId };
    } catch {
      return { state: "error", date, stories: [], quizMockId: null };
    }
  },

  /** The days of one month (YYYY-MM) that hold at least one published story — the calendar's dots. Paged. */
  async readPublishedDays(month: string): Promise<CaDaysResult> {
    const days = new Set<string>();
    try {
      const sb = createPublicServerSupabaseClient();
      for (let page = 0; page < MAX_PAGES; page++) {
        const { data, error } = await sb
          .from("current_affairs_articles")
          .select("id, slug, status, news_date, published_version_id, published_version:current_affairs_article_versions!fk_ca_articles_published_version(status)")
          .gte("news_date", `${month}-01`)
          .lte("news_date", lastDayOfMonth(month))
          .eq("status", "PUBLISHED")
          .not("published_version_id", "is", null)
          .order("id", { ascending: true })
          .range(page * PAGE, page * PAGE + PAGE - 1);
        if (error || !Array.isArray(data)) return { ok: false, days };
        const rows: unknown[] = data;
        for (const r of rows) {
          if (!isObj(r) || !isRenderableStory(isolationOf(r))) continue;
          const d = str(r.news_date).slice(0, 10);
          if (isDay(d) && d.startsWith(month)) days.add(d);
        }
        if (rows.length < PAGE) return { ok: true, days };
      }
      return { ok: true, days };
    } catch {
      return { ok: false, days };
    }
  },

  /**
   * Whether at least one story is published at all (any day) — the dashboard card stays hidden until then (owner
   * 30 Dec). true / false, or null when the read failed (the caller hides the card: it never guesses). Paged, newest
   * day first, and each row passes the same isolation rule as the pages (a pointer to a non-PUBLISHED version is not a
   * published story).
   */
  async hasAnyPublished(): Promise<boolean | null> {
    try {
      const sb = createPublicServerSupabaseClient();
      for (let page = 0; page < MAX_PAGES; page++) {
        const { data, error } = await sb
          .from("current_affairs_articles")
          .select("id, slug, status, news_date, published_version_id, published_version:current_affairs_article_versions!fk_ca_articles_published_version(status)")
          .eq("status", "PUBLISHED")
          .not("published_version_id", "is", null)
          .order("news_date", { ascending: false })
          .order("id", { ascending: true })
          .range(page * PAGE, page * PAGE + PAGE - 1);
        if (error || !Array.isArray(data)) return null;
        const rows: unknown[] = data;
        if (rows.some((r) => isObj(r) && isRenderableStory(isolationOf(r)))) return true;
        if (rows.length < PAGE) return false;
      }
      return false;
    } catch {
      return null;
    }
  },

  /** One published story by slug. Not published / a draft / unknown → "missing" (404); a failed read → "error". */
  async readStory(slug: string): Promise<CaStoryResult> {
    if (!/^[a-z0-9][a-z0-9-]{0,200}$/.test(slug)) return { state: "missing" };
    try {
      const sb = createPublicServerSupabaseClient();
      const { data, error } = await sb
        .from("current_affairs_articles")
        .select(DETAIL_SELECT)
        .eq("slug", slug)
        .eq("status", "PUBLISHED")
        .not("published_version_id", "is", null)
        .maybeSingle();
      if (error) return { state: "error" };
      const row: unknown = data;
      if (!isObj(row) || !isRenderableStory(isolationOf(row))) return { state: "missing" };
      // first publication: the earliest PUBLISHED version (published versions are immutable; a correction adds one)
      const first = await sb
        .from("current_affairs_article_versions")
        .select("published_at")
        .eq("article_id", str(row.id))
        .eq("status", "PUBLISHED")
        .not("published_at", "is", null)
        .order("published_at", { ascending: true })
        .limit(1);
      const firstRows: unknown[] = Array.isArray(first.data) ? first.data : [];
      const firstAt = !first.error && isObj(firstRows[0]) ? str(firstRows[0].published_at) || null : null;
      const story = toDetail(row, firstAt);
      return story ? { state: "ok", story } : { state: "missing" };
    } catch {
      return { state: "error" };
    }
  },
};
