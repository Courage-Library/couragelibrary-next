import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { must } from "@/lib/data/read-error";
import { pageAll } from "@/lib/supabase/page-all";
import { validAnswerKey } from "@/lib/questions/answer-key";
import { QA_RUN_SLUG_PREFIX } from "@/lib/qa/fixtures";
import { learnHref } from "@/lib/learn/paths";
import { LANDING_SAMPLE_QUESTION_IDS } from "@/content/landing-page/sample-questions";

/**
 * LANDING-2 (owner exception D2 + D3, 2026-11-25): the ONLY landing-path user of the service role. It may return ONLY
 *   (a) the exact servable practice-question count: published, current version with lifecycle PUBLISHED, not reserved
 *       for a PRO mock, not on a QA-fixture topic — the practice engine's own definition (lib/practice/server.ts);
 *   (b) the owner-curated sample questions BY ID (content/landing-page/sample-questions.ts): text, options, correct
 *       option, explanation, topic (+ its lesson link) — each id only when it is published, current, English, not
 *       PRO-reserved, has a valid answer key and an explanation, has no image, its topic has a servable lesson (never a
 *       test-content one: TEST-CONTENT-PUBLIC-COUNT) and is no
 *       QA fixture, and it is NOT in any live / upcoming / scheduled mock (any non-archived, non-dynamic, shared mock).
 * Rules: explicit column lists (never `*`), no user / attempt / answer-history table, every read bounded
 * (PUBLIC_STATS_TIMEOUT_MS) and through must() (a failed read throws → unstable_cache stores nothing), cached by tag,
 * and the exported readers NEVER throw: on any failure they return null / [] and the page hides that item.
 * `import "server-only"`: a client component importing this file fails the build. Gate: scripts/test_public_stats.cjs.
 * Backlog LANDING-2-RPC: replace with public SECURITY DEFINER read functions (STRICT migration) later.
 */

export const PUBLIC_STATS_TAG = "public-stats";
export const PUBLIC_STATS_TIMEOUT_MS = 6000;
const QUESTION_LIMIT = 5000;
const MIN_EXPLANATION = 20;

export interface SampleQuestion {
  id: string;
  text: string;
  options: Array<{ key: string; text: string }>;
  correct: string;
  explanation: string;
  topic: { name: string; learnHref: string };
  /** the topic's subject root ("quantitative-aptitude", …) — the copy maps it to a label */
  subject: string;
}

function bounded<T>(work: PromiseLike<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`public stats read timed out: ${what}`)), PUBLIC_STATS_TIMEOUT_MS);
  });
  return Promise.race([Promise.resolve(work), timeout]).finally(() => clearTimeout(timer));
}

async function reservedIds(admin: ReturnType<typeof createAdminServerSupabaseClient>): Promise<Set<string>> {
  const rows = must(await bounded(admin.rpc("fn_reserved_question_ids"), "reserved"), "reserved questions");
  return new Set(((rows as unknown[]) ?? []).map(String));
}

async function fixtureTopicIds(admin: ReturnType<typeof createAdminServerSupabaseClient>): Promise<Set<string>> {
  const rows = must(await bounded(admin.from("canonical_taxonomy_nodes").select("id").like("slug", `${QA_RUN_SLUG_PREFIX}%`).limit(QUESTION_LIMIT), "fixture topics"), "fixture topics");
  return new Set((rows ?? []).map((r) => r.id));
}

async function servableQuestionCountUncached(): Promise<number> {
  const admin = createAdminServerSupabaseClient();
  const [reserved, fixtures, rows] = await Promise.all([
    reservedIds(admin),
    fixtureTopicIds(admin),
    // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): pages of 1,000 up to QUESTION_LIMIT (stable order + .range): the old
    // `.limit(QUESTION_LIMIT)` was cut at 1,000 by the Data API, so the bound below never fired. The rows are needed (not a
    // head count): PRO-reserved ids (an RPC list) and QA-fixture topics are dropped from the count in the app.
    bounded(
      pageAll((from, to) =>
      admin
        .from("questions")
        .select("id, canonical_topic_id, question_versions!inner(id, passage_version_id, passage_versions(is_current, lifecycle_status, passages(status)))")
        .eq("status", "published")
        .eq("time_sensitive", false) // IMPORTER-POLISH-B
        .eq("question_versions.is_current", true)
        .eq("question_versions.lifecycle_status", "PUBLISHED")
        .order("id")
        .range(from, to), QUESTION_LIMIT),
      "questions",
    ).then((r) => must(r, "questions")),
  ]);
  // bounded read: QUESTION_LIMIT rows (pageAll stopped at its max) means the count could be cut — never show a number that may be wrong
  if ((rows ?? []).length >= QUESTION_LIMIT) throw new Error("public stats: question count above the read bound");
  return (rows ?? []).filter((q) => !reserved.has(q.id) && !(q.canonical_topic_id && fixtures.has(q.canonical_topic_id)) && onPublishedPassage(q.question_versions)).length;
}

/**
 * PASSAGE-GROUPS P2b (owner 29 Dec 2026): a question of a reading / cloze set counts (practice serves it) — but only on the
 * current PUBLISHED version of a published passage (the 192 rule); a single question has no passage and always passes.
 * The landing samples below stay set-free (a sample shows one question without its passage).
 */
type PassageEmbed = { is_current: boolean; lifecycle_status: string; passages: { status: string } | Array<{ status: string }> | null };
function onPublishedPassage(versions: Array<{ passage_version_id: string | null; passage_versions: PassageEmbed | PassageEmbed[] | null }> | null | undefined): boolean {
  return (versions ?? []).some((v) => {
    if (!v.passage_version_id) return true;
    const pv = Array.isArray(v.passage_versions) ? v.passage_versions[0] : v.passage_versions;
    const pa = pv ? (Array.isArray(pv.passages) ? pv.passages[0] : pv.passages) : null;
    return Boolean(pv && pv.is_current && pv.lifecycle_status === "PUBLISHED" && pa?.status === "published");
  });
}

const hasImage = (s: string | null | undefined) => typeof s === "string" && (s.includes("![") || /<img/i.test(s));

async function sampleQuestionsUncached(ids: readonly string[]): Promise<SampleQuestion[]> {
  if (ids.length === 0) return [];
  const admin = createAdminServerSupabaseClient();
  const [reserved, fixtures, versions, allVersions, servable] = await Promise.all([
    reservedIds(admin),
    fixtureTopicIds(admin),
    bounded(
      admin
        .from("question_versions")
        .select(
          "id, question_id, language, question_text, question_image_url, question_options(option_key, option_text, option_image_url, order_index), question_answers(correct_option_key, explanation_md), questions!inner(status, canonical_topic_id)",
        )
        .in("question_id", [...ids])
        .eq("is_current", true)
        .eq("lifecycle_status", "PUBLISHED")
        .eq("language", "en")
        .eq("questions.status", "published")
        .eq("questions.time_sensitive", false)
        .is("passage_version_id", null), // PASSAGE-GROUPS P1 / P2b: the landing samples stay set-free (no passage on the landing)
      "sample versions",
    ).then((r) => must(r, "sample versions")),
    bounded(admin.from("question_versions").select("id, question_id").in("question_id", [...ids]), "sample version ids").then((r) => must(r, "sample version ids")),
    bounded(admin.rpc("fn_servable_node_lessons"), "servable lessons").then((r) => must(r, "servable lessons")),
  ]);
  // never a question that any live / upcoming / scheduled mock uses (its key must not leak): any non-archived,
  // non-dynamic, shared mock that holds ANY version of it
  const versionIds = (allVersions ?? []).map((v) => v.id);
  const inMock = new Set<string>();
  if (versionIds.length) {
    const used = must(
      await bounded(
        admin.from("mock_questions").select("question_version_id, mock_tests!inner(status, is_dynamic, created_for_user_id)").in("question_version_id", versionIds),
        "mock usage",
      ),
      "mock usage",
    );
    const byVersion = new Map((allVersions ?? []).map((v) => [v.id, v.question_id]));
    for (const u of used ?? []) {
      const m = Array.isArray(u.mock_tests) ? u.mock_tests[0] : u.mock_tests;
      if (m && m.status !== "archived" && m.is_dynamic === false && m.created_for_user_id === null) inMock.add(byVersion.get(u.question_version_id) ?? "");
    }
  }
  const topicIds = [...new Set((versions ?? []).map((v) => (Array.isArray(v.questions) ? v.questions[0] : v.questions)?.canonical_topic_id).filter((x): x is string => !!x))];
  const topics = topicIds.length
    ? must(
        await bounded(admin.from("canonical_taxonomy_nodes").select("id, name, slug, hierarchy_path, parent_id, is_active, is_internal").in("id", topicIds), "sample topics"),
        "sample topics",
      )
    : [];
  // TEST-CONTENT-PUBLIC-COUNT (b): "its topic has a servable lesson" never counts a test-content lesson (QA fixture)
  const servableRows = (servable as Array<{ node_id: string; document_id: string }>) ?? [];
  const testDocs = new Set<string>();
  const docIds = [...new Set(servableRows.map((r) => r.document_id))];
  for (let k = 0; k < docIds.length; k += 200) {
    const flags = must(await bounded(admin.from("learning_documents").select("id").in("id", docIds.slice(k, k + 200)).eq("is_test_content", true), "test-content flags"), "test-content flags");
    for (const f of flags ?? []) testDocs.add(f.id);
  }
  const lessonNodes = new Set(servableRows.filter((r) => !testDocs.has(r.document_id)).map((r) => r.node_id));
  const topicById = new Map((topics ?? []).map((t) => [t.id, t]));

  const out: SampleQuestion[] = [];
  for (const id of ids) {
    const v = (versions ?? []).find((x) => x.question_id === id);
    if (!v || reserved.has(id) || inMock.has(id)) continue;
    const q = Array.isArray(v.questions) ? v.questions[0] : v.questions;
    const topic = q?.canonical_topic_id ? topicById.get(q.canonical_topic_id) : undefined;
    if (!topic || !topic.is_active || topic.is_internal || fixtures.has(topic.id) || !lessonNodes.has(topic.id)) continue;
    const options = [...(v.question_options ?? [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0) || a.option_key.localeCompare(b.option_key));
    if (v.question_image_url || hasImage(v.question_text) || options.some((o) => o.option_image_url || hasImage(o.option_text))) continue;
    const correct = validAnswerKey(v.question_answers, options);
    const answer = Array.isArray(v.question_answers) ? v.question_answers[0] : v.question_answers;
    const explanation = (answer?.explanation_md ?? "").trim();
    if (!correct || explanation.length < MIN_EXPLANATION) continue;
    out.push({
      id,
      text: v.question_text,
      options: options.map((o) => ({ key: o.option_key, text: o.option_text })),
      correct,
      explanation,
      topic: { name: topic.name, learnHref: learnHref(topic.hierarchy_path) },
      subject: topic.hierarchy_path.split(".")[0],
    });
  }
  return out;
}

const cachedCount = unstable_cache(servableQuestionCountUncached, ["landing-public-stats", "question-count", "v1"], { tags: [PUBLIC_STATS_TAG], revalidate: 600 });
const cachedSamples = unstable_cache(() => sampleQuestionsUncached(LANDING_SAMPLE_QUESTION_IDS), ["landing-public-stats", "samples", "v2", LANDING_SAMPLE_QUESTION_IDS.join(",")], {
  tags: [PUBLIC_STATS_TAG],
  revalidate: 600,
});

/** (a) the exact servable practice-question count, or null when it cannot be read right now (→ the item is hidden) */
export async function loadServableQuestionCount(): Promise<number | null> {
  return cachedCount().catch(() => null);
}

/** (b) the owner-curated sample questions that pass every rule, in config order; [] on any failure (→ section hidden) */
export async function loadSampleQuestions(): Promise<SampleQuestion[]> {
  return cachedSamples().catch(() => []);
}
