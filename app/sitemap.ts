import type { MetadataRoute } from "next";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { siteConfig } from "@/config/site";
import { getAppEnv } from "@/config/env";
import { isFeatureEnabled } from "@/config/features";
import { ExamModuleRegistry } from "@/services/exam-knowledge/exam-module-registry";
import { ExamModuleKey } from "@/types/exam-knowledge";
import { learnSitemapEntries } from "@/lib/learn/sitemap";
import { canonicalLessonPath, EMPTY_TOPIC_CANON } from "@/lib/learn/topic-canon";
import { loadTopicCanon } from "@/services/learning/topic-canon.service";
import { caSitemapEntries, logSitemapReadFailure } from "@/lib/seo/ca-sitemap";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { categoryHubEntries } from "@/lib/seo/category-sitemap";
import { isServableDocumentRow } from "@/lib/learning/servable-document";

export const revalidate = 3600; // Revalidate sitemap hourly
const SITEMAP_FETCH_TIMEOUT_MS = 8000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = siteConfig.url;

  // 1. Static public routes that exist and render for anonymous visitors (decision #49, UX-2a.1).
  //    Private/admin routes are omitted; scripts/test_ux2a_landing.cjs checks every static URL answers 200.
  // LANDING-1.1: the landing page in both languages, with hreflang alternates that match the pages' own (en → /,
  // hi → /hi; x-default stays in the page metadata)
  const landingAlternates = { languages: { en: baseUrl, hi: `${baseUrl}/hi` } };
  const staticEntries: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 1.0,
      alternates: landingAlternates,
    },
    {
      url: `${baseUrl}/hi`,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 1.0,
      alternates: landingAlternates,
    },
    {
      url: `${baseUrl}${siteConfig.routes.exams}`,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${baseUrl}${siteConfig.routes.currentAffairs}`,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/practice`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/mock-tests`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.7,
    },
    // UX-2b public pages (indexable). Coming-soon exam hubs are noindex and never listed (only active exams below).
    // LANDING-2: /featured and the public Mistake Vault page
    ...["/pricing", "/about", "/cnts", "/help", "/terms", "/privacy", "/refund-policy", "/shipping-policy", "/contact", "/featured", "/features/mistake-vault"].map((p) => ({
      url: `${baseUrl}${p}`,
      lastModified: new Date(),
      changeFrequency: "monthly" as const,
      priority: 0.5,
    })),
    // LANDING-2: the public Memory Lock page only while its flag is on (off → the page is a 404)
    ...(isMemoryLockEnabled()
      ? [
          {
            url: `${baseUrl}/features/memory-lock`,
            lastModified: new Date(),
            changeFrequency: "monthly" as const,
            priority: 0.5,
          },
        ]
      : []),
  ];

  try {
    const env = getAppEnv();
    if (!env.supabaseUrl || !env.supabaseAnonKey) {
      return staticEntries;
    }

    const supabase = createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      // CI-FLAKE-1: this route is prerendered by `next build` (ISR) — a hung or dropped connection must never stall or
      // crash the build: every request is bounded, and any failure falls back to the static entries below
      global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(SITEMAP_FETCH_TIMEOUT_MS) }) },
    });

    // 2. Fetch Active Exams, Published Modules, Published Articles, Published Courses, Published Current Affairs in parallel
    const [examsRes, docsRes, articlesRes, coursesRes, caRes, categoriesRes] = await Promise.all([
      supabase
        .from("exams")
        .select("id, slug, updated_at, category_id")
        .eq("is_active", true),
      supabase
        .from("exam_knowledge_documents")
        .select("exam_id, module_key, updated_at, status, current_published_version_id")
        .eq("status", "PUBLISHED")
        .not("current_published_version_id", "is", null),
      supabase
        // GAP2-2a: learning documents (FREE + PRO) replace legacy articles.
        .from("learning_documents")
        // LEARN-CANONICAL L1 (decision 118): the fields of the servable rule — only what /articles/<slug> can serve is listed
        .select(
          "canonical_slug, updated_at, status, current_published_version_id, learning_units!inner(is_active), current_version:document_versions!fk_learning_doc_current_published_version(id, is_published, review_status, content_format)"
        )
        .eq("status", "PUBLISHED")
        // CA-6: a node lesson's URL is its /learn master page (listed below); /articles/<slug> only redirects
        .neq("document_type", "NODE_LESSON")
        .not("current_published_version_id", "is", null),
      supabase
        .from("courses")
        .select("slug, updated_at")
        .eq("is_published", true),
      // SITEMAP-CA-1: the public (anon, RLS) read of published CA, with the pointed-to version's status + published_at;
      // caSitemapEntries re-checks every isolation rule on the rows (lib/seo/ca-sitemap.ts)
      supabase
        .from("current_affairs_articles")
        .select("slug, status, published_version_id, news_date, published_at, updated_at, published_version:current_affairs_article_versions!fk_ca_articles_published_version(status, published_at)")
        .eq("status", "PUBLISHED")
        .not("published_version_id", "is", null),
      // SEO-1: the category hubs (/exams/<category>) — listed only with at least one active exam (lib/seo/category-sitemap.ts)
      supabase
        .from("exam_categories")
        .select("id, slug, is_active, is_internal, updated_at"),
    ]);

    // SITEMAP-CA-1: no silent read failure — each failed read logs one structured warning; the rest still renders
    if (examsRes.error) logSitemapReadFailure("exams", examsRes.error);
    if (docsRes.error) logSitemapReadFailure("exam_knowledge_documents", docsRes.error);
    if (articlesRes.error) logSitemapReadFailure("learning_documents", articlesRes.error);
    if (coursesRes.error) logSitemapReadFailure("courses", coursesRes.error);
    if (caRes.error) logSitemapReadFailure("current_affairs", caRes.error);
    if (categoriesRes.error) logSitemapReadFailure("exam_categories", categoriesRes.error);

    const dynamicEntries: MetadataRoute.Sitemap = [];
    const activeExamsMap = new Map<string, { slug: string; updated_at?: string }>();

    // A. Active Exam Hub URLs (/exams/[slug])
    if (examsRes.data && Array.isArray(examsRes.data)) {
      for (const exam of examsRes.data) {
        if (!exam.slug) continue;
        activeExamsMap.set(exam.id, { slug: exam.slug, updated_at: exam.updated_at });
        dynamicEntries.push({
          url: `${baseUrl}/exams/${exam.slug}`,
          lastModified: exam.updated_at ? new Date(exam.updated_at) : new Date(),
          changeFrequency: "weekly",
          priority: 0.85,
        });
      }
    }

    // A2. SEO-1: category hubs with at least one active exam (needs both reads; a failed exams read lists none)
    if (Array.isArray(categoriesRes.data) && Array.isArray(examsRes.data) && !examsRes.error) {
      dynamicEntries.push(...categoryHubEntries(baseUrl, categoriesRes.data, examsRes.data));
    }

    // B. Published Exam Knowledge Module URLs (/exams/[slug]/[moduleSlug])
    if (docsRes.data && Array.isArray(docsRes.data)) {
      for (const doc of docsRes.data) {
        const exam = activeExamsMap.get(doc.exam_id);
        if (!exam || !doc.module_key) continue;

        const moduleSlug = ExamModuleRegistry.getModuleSlug(doc.module_key as ExamModuleKey);
        dynamicEntries.push({
          url: `${baseUrl}/exams/${exam.slug}/${moduleSlug}`,
          lastModified: doc.updated_at ? new Date(doc.updated_at) : new Date(),
          changeFrequency: "weekly",
          priority: 0.8,
        });
      }
    }

    // C. Published learning documents (/articles/[canonical_slug])
    if (articlesRes.data && Array.isArray(articlesRes.data)) {
      for (const doc of articlesRes.data) {
        // LEARN-CANONICAL L1: a non-servable row (legacy MDX format, unpublished / non-current version, inactive unit)
        // is a 404 at /articles/<slug> — never listed
        if (!doc.canonical_slug || !isServableDocumentRow(doc)) continue;
        dynamicEntries.push({
          url: `${baseUrl}/articles/${doc.canonical_slug}`,
          lastModified: doc.updated_at ? new Date(doc.updated_at) : new Date(),
          changeFrequency: "weekly",
          priority: 0.75,
        });
      }
    }

    // CA-6. Master lesson pages (+ hreflang), exam courses and exam-topic pages — from published reads only
    try {
      const { data: servable } = await supabase.rpc("fn_servable_node_lessons");
      // CA-7 SEO-HYGIENE-1: QA test content is never listed (an unreadable flag counts as test content: fail closed)
      const servableRows = Array.isArray(servable) ? servable : [];
      const { data: flags, error: flagsError } = servableRows.length
        ? await supabase.from("learning_documents").select("id, is_test_content").in("id", servableRows.map((l) => l.document_id))
        : { data: [], error: null };
      const indexable = new Set(flagsError ? [] : (flags || []).filter((f) => f.is_test_content === false).map((f) => f.id));
      const lessons = servableRows.filter((l) => indexable.has(l.document_id)).map((l) => ({ nodeId: l.node_id, hiCurrent: l.hi_current, publishedAt: l.published_at }));
      if (lessons.length) {
        // CA-7: an exam course page is listed only while the course is LIVE (launched)
        const { data: launches } = await supabase.from("exam_course_launches").select("exam_id, status").eq("status", "LIVE");
        const liveExams = new Set((launches || []).map((x) => x.exam_id));
        const { data: nodes } = await supabase.from("canonical_taxonomy_nodes").select("id, hierarchy_path").eq("is_active", true).in("id", lessons.map((l) => l.nodeId));
        // SEO-TOPIC-CANON-1: a lesson a flagged topic serves is listed at the topic URL only (its subtopic URL 308s there)
        const canon = await loadTopicCanon().catch(() => EMPTY_TOPIC_CANON);
        const paths = Object.fromEntries((nodes || []).map((n) => [n.id, canonicalLessonPath(n.hierarchy_path, canon)]));
        const examCourses: { slug: string; nodeIds: string[]; live: boolean }[] = [];
        for (const [examId, exam] of activeExamsMap) {
          const { data: outline } = await supabase.rpc("fn_exam_course_outline", { p_exam_id: examId });
          const chapters = outline && typeof outline === "object" && !Array.isArray(outline) && Array.isArray((outline as { chapters?: unknown }).chapters) ? ((outline as { chapters: Array<{ lessons?: Array<{ node_id?: string }> }> }).chapters) : [];
          examCourses.push({ slug: exam.slug, live: liveExams.has(examId), nodeIds: chapters.flatMap((c) => (c.lessons || []).map((l) => l.node_id).filter((x): x is string => typeof x === "string")) });
        }
        dynamicEntries.push(...learnSitemapEntries(baseUrl, lessons, paths, examCourses));
      }
    } catch (lessonError) {
      // the lesson entries are optional: the rest of the sitemap still renders (SITEMAP-CA-1: but never silently)
      logSitemapReadFailure("lessons", lessonError);
    }

    // D. Published Courses (/courses/[slug]) — only while FEATURE_COURSES is on (the pages 404 otherwise)
    if (isFeatureEnabled("COURSES") && coursesRes.data && Array.isArray(coursesRes.data)) {
      for (const course of coursesRes.data) {
        if (!course.slug) continue;
        dynamicEntries.push({
          url: `${baseUrl}/courses/${course.slug}`,
          lastModified: course.updated_at ? new Date(course.updated_at) : new Date(),
          changeFrequency: "weekly",
          priority: 0.75,
        });
      }
    }

    // E. Published Current Affairs: articles, their date pages and month pages (SITEMAP-CA-1, lib/seo/ca-sitemap.ts)
    if (Array.isArray(caRes.data)) {
      const ca = caSitemapEntries(baseUrl, caRes.data);
      if (ca.capped) logSitemapReadFailure("current_affairs", { code: "CA_SITEMAP_CAPPED" });
      dynamicEntries.push(...ca.entries);
    }

    return [...staticEntries, ...dynamicEntries];
  } catch (error) {
    // Fail-safe: always return the static routes on a database or network failure — and say so (SITEMAP-CA-1)
    logSitemapReadFailure("sitemap", error);
    return staticEntries;
  }
}

