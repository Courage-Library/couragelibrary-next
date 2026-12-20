import "server-only";
import { REVIEW_VIEWED_ACTION } from "@/lib/question-factory/fast-review";
import { unstable_cache } from "next/cache";
import { isTestAccount, TEST_ACCOUNT_DOMAINS } from "./test-accounts";
import { loadWaitingCounts } from "./support-inbox.server";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { teamRolesOf } from "@/lib/auth/team-roles.server";
import type { PermissionKey } from "@/lib/auth/permissions";
import { deployedVersion } from "@/lib/deploy/version";
import { listFeedback, FEEDBACK_ADMIN_LIMIT } from "@/lib/expo/feedback-store.server";
import { summarizeFeedback } from "@/lib/expo/feedback-summary";
import { istRange } from "@/lib/expo/feedback-filter";
import { planMockSections } from "@/lib/mocks/mock-plan";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { getFocusQueueCount, humanAction } from "./today";
import {
  auditSentence,
  buildReadiness,
  change,
  chartFinding,
  countInPeriods,
  istDay,
  istMonthStart,
  netPaidThisMonth,
  periodBounds,
  PRO_TYPES,
  proMembersAt,
  summarizeActivity,
  summarizeStudents,
  type AccountRow,
  type ActivityRow,
  type Change,
  type NeedItem,
  type PaymentRow,
  type PeriodDays,
  type ReadinessInput,
  type ReadinessRow,
} from "./dashboard-core";
import type { NavFlags } from "./nav";

/**
 * ADMIN-UX-15 — the admin Dashboard read model (READ ONLY, service role, called only from /admin AFTER
 * requireAdminPage). Three parts:
 *   needs you    LIVE head counts (never cached): "questions waiting review" is getFocusQueueCount() itself, so the number
 *                always equals the sidebar badge; tickets / reports / flags are ADMIN-UX-13's loadWaitingCounts (the
 *                numbers of Reports & support); the rest use Today's sources and filters unchanged. Role-aware:
 *                an item exists only when the role can open its page (question reports, Library Pro = admin pages).
 *   readiness    cached 5 min under ["admin-dashboard", "readiness", <role group>] — the same for every period
 *   admin block  KPIs, chart, ₹, recent activity, feedback: computed and cached ONLY for an admin, under
 *                ["admin-dashboard", "admin", <period>]. A staff render never calls it, so staff never receive
 *                these values (not in props, not in HTML).
 * Honesty: every tile is null on a failed or cut-short read ("Not available"), never a partial number. A result with any
 * null tile is NOT cached (thrown past unstable_cache and returned as is), so a passing failure is not kept for 5 min.
 * Test accounts (ADMIN-UX-13's isTestAccount — the one test-account rule) and admin / staff accounts never count as students.
 */

const DAY = 86400e3;
const CACHE_SECONDS = 300;
export const DASHBOARD_CACHE_TAG = "admin-dashboard";
/** listUsers: 1,000 per page; more than USERS_MAX_PAGES full pages → students "Not available" (never an undercount) */
const USERS_PER_PAGE = 1000;
const USERS_MAX_PAGES = 20;
/** activity / payment / entitlement reads: more rows than this → that tile "Not available" */
const ROWS_MAX = 20_000;
const IN_CHUNK = 150;
const RECENT_LIMIT = 8;

function logRead(part: string, code?: string | null) {
  reportWriteFailure({ fn: "AdminDashboard", table: part, op: "select", code: code ?? null, ids: { part } });
}

type Count = PromiseLike<{ count: number | null; error: { code?: string } | null }>;
/** a head count, or null when it failed — the query is BUILT inside (a thunk), so even a thrown client error is a null */
async function count(part: string, q: () => Count): Promise<number | null> {
  try {
    const { count: n, error } = await q();
    if (error) {
      logRead(part, error.code);
      return null;
    }
    return n ?? 0;
  } catch {
    logRead(part, "THREW");
    return null;
  }
}

/** run a query builder inside an async function: a synchronous throw becomes a rejection the caller handles */
async function run<T>(build: () => PromiseLike<T>): Promise<T> {
  return await build();
}

/** every row of a paged read, or null when it failed or hit the bound */
async function rows<T>(part: string, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = ROWS_MAX): Promise<T[] | null> {
  let r: Awaited<ReturnType<typeof pageAll<T>>>;
  try {
    r = await pageAll<T>(build, max);
  } catch {
    logRead(part, "THREW");
    return null;
  }
  if (r.error || r.truncated) {
    logRead(part, r.truncated ? "TRUNCATED" : ((r.error as { code?: string } | null)?.code ?? null));
    return null;
  }
  return r.data;
}

const chunks = <T,>(a: T[], n = IN_CHUNK): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// ── needs you (live) ──────────────────────────────────────────────────────────────────────────────────────────────

export async function getNeedsYou(input: { can: (key: PermissionKey) => boolean; flags: NavFlags }): Promise<NeedItem[]> {
  const sb = createAdminServerSupabaseClient();
  // RBAC-FIX R-A: a row shows only when the viewer can open its page (the same key as that page's guard)
  const can = input.can;
  const isAdmin = can("question_reports.manage");
  const head = { count: "exact" as const, head: true };
  const nowIso = new Date().toISOString();
  const [waiting, review, ca, library, logos] = await Promise.all([
    // ADMIN-UX-13 (owner item 150): tickets / reports / flags — the SAME numbers as Reports & support (no second definition). It
    // returns null both for "not for this viewer" and "could not be read"; which rows show is decided below from the
    // role and the support switch, so a null on a shown row is "Not available", never 0. A throw → all null.
    loadWaitingCounts(isAdmin).catch(() => {
      logRead("waiting_counts", "THREW");
      return { tickets: null, reports: null, flags: null };
    }),
    getFocusQueueCount(),
    count("current_affairs_articles", () => sb.from("current_affairs_articles").select("id", head).in("status", ["DRAFT", "IN_REVIEW"])),
    can("pro.grant")
      ? count(
          "user_entitlements",
          () => sb.from("user_entitlements").select("id", head).eq("source", "LIBRARY").eq("is_active", true).is("revoked_at", null).gt("expires_at", nowIso).lte("expires_at", new Date(Date.now() + 7 * DAY).toISOString()),
        )
      : Promise.resolve(undefined),
    examsWithoutLogo(sb),
  ]);
  const items: NeedItem[] = [];
  if (input.flags.SUPPORT && can("tickets.view")) items.push({ key: "tickets", label: "Support tickets open", count: waiting.tickets, href: "/admin/support?status=OPEN" });
  if (isAdmin) items.push({ key: "reports", label: "Question reports open", count: waiting.reports, href: "/admin/support/question-reports?status=OPEN" });
  if (can("questions.review")) items.push({ key: "review", label: "Questions waiting for review", count: review, href: "/admin/questions/review" }); // the sidebar's Questions › Review (ADMIN-UX-11)
  if (can("moderation.act")) items.push({ key: "flags", label: "Community flags waiting", count: waiting.flags, href: "/admin/support/flags" });
  if (can("current_affairs.edit")) items.push({ key: "ca", label: "Current-affairs drafts", count: ca, href: "/admin/current-affairs" });
  if (library !== undefined) items.push({ key: "library", label: "Library Pro ending in 7 days", count: library, href: "/admin/students/library-pro" });
  // EXAM-LOGO-1 (owner decision 8): moved here from Today's "Also" line; shown only when it is not 0
  if (logos !== 0 && can("exams.edit")) items.push({ key: "logos", label: "Exams without a logo", count: logos, href: "/admin/exams" });
  return items;
}

/** EXAM-LOGO-1: exams (not the internal QA exam) that show neither their own nor their body's logo — Today's query */
async function examsWithoutLogo(sb: AppSupabaseClient): Promise<number | null> {
  const { data, error } = await run(() => sb.from("exams").select("id, slug, logo_override_path, conducting_org:conducting_orgs(logo_path)").neq("slug", "qa-syllabus-test")).catch(() => ({ data: null, error: { code: "THREW" } }));
  if (error) {
    logRead("exams.logo", error.code);
    return null;
  }
  return (data ?? []).filter((e) => {
    const org = Array.isArray(e.conducting_org) ? e.conducting_org[0] : e.conducting_org;
    return !e.logo_override_path && !org?.logo_path;
  }).length;
}

// ── caching with honest failures ──────────────────────────────────────────────────────────────────────────────────

class DashboardPartial<T> extends Error {
  constructor(readonly value: T) {
    super("ADMIN_DASHBOARD_PARTIAL");
    this.name = "DashboardPartial";
  }
}

/** cache a complete result for CACHE_SECONDS; a result with a failed tile is returned but never cached */
async function cachedComplete<T>(key: string[], compute: () => Promise<{ value: T; complete: boolean }>): Promise<T> {
  const run = async () => {
    const r = await compute();
    if (!r.complete) throw new DashboardPartial(r.value);
    return r.value;
  };
  try {
    return await unstable_cache(run, key, { revalidate: CACHE_SECONDS, tags: [DASHBOARD_CACHE_TAG] })();
  } catch (e) {
    if (e instanceof DashboardPartial || (e as { name?: string } | null)?.name === "DashboardPartial") return (e as DashboardPartial<T>).value;
    // the cache itself failed: compute directly (the same honest rules)
    return (await compute()).value;
  }
}

// ── content readiness (cached per role group) ─────────────────────────────────────────────────────────────────────

export async function getReadiness(): Promise<ReadinessRow[] | null> {
  // the same rows for every viewer (only the coverage link differs, decided in the view)
  return cachedComplete(["admin-dashboard", "readiness", "team", "v1"], async () => {
    const value = await readinessUncached().catch(() => {
      logRead("readiness", "THREW");
      return null;
    });
    return { value, complete: value !== null };
  });
}

type Sb = AppSupabaseClient;

async function readinessUncached(): Promise<ReadinessRow[] | null> {
  const sb: Sb = createAdminServerSupabaseClient();
  const [exams, cats] = await Promise.all([
    rows<{ id: string; title: string; slug: string; is_active: boolean; category_id: string | null }>("exams", (f, t) => sb.from("exams").select("id, title, slug, is_active, category_id").order("id").range(f, t)),
    run(() => sb.from("exam_categories").select("id, is_internal")),
  ]);
  if (!exams || cats.error) {
    if (cats.error) logRead("exam_categories", cats.error.code);
    return null;
  }
  // internal (QA) exams never appear (the exams list hides them the same way)
  const internal = new Set((cats.data ?? []).filter((c) => c.is_internal).map((c) => c.id));
  const list = exams.filter((e) => !(e.category_id && internal.has(e.category_id)) && !e.slug.startsWith("qa-"));
  if (!list.length) return [];
  const ids = list.map((e) => e.id);

  const [cycles, guides, lessons] = await Promise.all([
    run(() => sb.from("exam_cycles").select("id, exam_id, cycle_year, status, exam_patterns(id, is_active, tier_name, created_at)").in("exam_id", ids).neq("status", "archived").order("cycle_year", { ascending: false })),
    rows<{ id: string; exam_id: string; module_key: string; status: string; current_published_version_id: string | null }>("exam_knowledge_documents", (f, t) =>
      sb.from("exam_knowledge_documents").select("id, exam_id, module_key, status, current_published_version_id").in("exam_id", ids).order("id").range(f, t),
    ),
    lessonsPerExam(sb, ids),
  ]);
  if (cycles.error || !guides || !lessons) {
    if (cycles.error) logRead("exam_cycles", cycles.error.code);
    return null;
  }

  // the pattern: the newest non-archived cycle that has an active pattern → its first active tier (by tier name)
  const patternOf = new Map<string, string>();
  for (const c of cycles.data ?? []) {
    if (patternOf.has(c.exam_id)) continue;
    const active = (c.exam_patterns ?? []).filter((p) => p.is_active).sort((a, b) => String(a.tier_name ?? "").localeCompare(String(b.tier_name ?? ""), "en", { numeric: true }) || String(a.created_at).localeCompare(String(b.created_at)));
    if (active[0]) patternOf.set(c.exam_id, active[0].id);
  }
  const patternIds = [...new Set(patternOf.values())];
  const sections = patternIds.length
    ? await sb.from("pattern_sections").select("id, pattern_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark, choice_group").in("pattern_id", patternIds)
    : { data: [], error: null };
  if (sections.error) {
    logRead("pattern_sections", sections.error.code);
    return null;
  }

  const plans = new Map(
    list.map((e) => {
      const pid = patternOf.get(e.id);
      const plan = pid ? planMockSections({ pattern_id: pid, test_type: "full_length", description: null }, "", sections.data ?? []) : [];
      return [e.id, pid ? plan : null] as const;
    }),
  );

  // published questions that a full mock may take, per section subject (MOCK-SAFETY-1's own count)
  const eligibleByExam = new Map<string, Map<string, number>>();
  const counted = await Promise.all(
    list.map(async (e) => {
      const plan = plans.get(e.id);
      const subjects = [...new Set((plan ?? []).map((s) => s.subjectId).filter(Boolean))];
      if (!subjects.length) return true;
      const { data, error } = await sb.rpc("fn_mock_section_counts", { p_exam_id: e.id, p_subject_ids: subjects });
      if (error) {
        logRead("fn_mock_section_counts", error.code);
        return false;
      }
      eligibleByExam.set(e.id, new Map(((data ?? []) as Array<{ subject_id: string; eligible: number }>).map((r) => [r.subject_id, Number(r.eligible) || 0])));
      return true;
    }),
  );
  if (counted.some((ok) => !ok)) return null;

  const guidesOf = new Map<string, Set<string>>();
  for (const g of guides) {
    if (g.status !== "PUBLISHED" || !g.current_published_version_id) continue;
    guidesOf.set(g.exam_id, (guidesOf.get(g.exam_id) ?? new Set()).add(g.module_key));
  }

  const inputs: ReadinessInput[] = list.map((e) => ({
    examId: e.id,
    title: e.title,
    live: Boolean(e.is_active),
    sections: plans.get(e.id)?.map((s) => ({ subjectId: s.subjectId, name: s.sectionName, required: s.required, choiceGroup: s.choiceGroup })) ?? null,
    eligible: eligibleByExam.get(e.id) ?? new Map(),
    lessons: lessons.get(e.id) ?? 0,
    guides: guidesOf.get(e.id)?.size ?? 0,
  }));
  return buildReadiness(inputs);
}

/**
 * Published node lessons per exam: distinct lesson documents (fn_servable_node_lessons — published, BLOCKS, non-internal
 * nodes) on the topics mapped from the exam's active published syllabus. null when any read failed or was cut short.
 */
async function lessonsPerExam(sb: Sb, examIds: string[]): Promise<Map<string, number> | null> {
  const versions = await sb.from("exam_syllabus_versions").select("id, exam_id").in("exam_id", examIds).eq("status", "PUBLISHED").eq("is_active", true);
  if (versions.error) {
    logRead("exam_syllabus_versions", versions.error.code);
    return null;
  }
  const examOfVersion = new Map((versions.data ?? []).map((v) => [v.id, v.exam_id]));
  if (!examOfVersion.size) return new Map();
  const units: Array<{ id: string; syllabus_version_id: string }> = [];
  for (const part of chunks([...examOfVersion.keys()])) {
    const r = await rows<{ id: string; syllabus_version_id: string }>("exam_syllabus_nodes", (f, t) => sb.from("exam_syllabus_nodes").select("id, syllabus_version_id").in("syllabus_version_id", part).order("id").range(f, t));
    if (!r) return null;
    units.push(...r);
  }
  const examOfUnit = new Map(units.map((u) => [u.id, examOfVersion.get(u.syllabus_version_id) ?? ""]));
  const topicsOfExam = new Map<string, Set<string>>();
  for (const part of chunks([...examOfUnit.keys()])) {
    const r = await rows<{ syllabus_node_id: string; canonical_node_id: string | null }>("exam_syllabus_canonical_mappings", (f, t) =>
      sb.from("exam_syllabus_canonical_mappings").select("id, syllabus_node_id, canonical_node_id").in("syllabus_node_id", part).not("canonical_node_id", "is", null).order("id").range(f, t),
    );
    if (!r) return null;
    for (const m of r) {
      const exam = examOfUnit.get(m.syllabus_node_id);
      if (exam && m.canonical_node_id) topicsOfExam.set(exam, (topicsOfExam.get(exam) ?? new Set()).add(m.canonical_node_id));
    }
  }
  const servable = await rows<{ node_id: string; document_id: string }>("fn_servable_node_lessons", (f, t) => sb.rpc("fn_servable_node_lessons").select("node_id, document_id").order("document_id").range(f, t));
  if (!servable) return null;
  const out = new Map<string, number>();
  for (const [exam, topics] of topicsOfExam) out.set(exam, new Set(servable.filter((s) => topics.has(s.node_id)).map((s) => s.document_id)).size);
  return out;
}

// ── admin block (cached per period, admins only) ──────────────────────────────────────────────────────────────────

export interface Kpi {
  value: number;
  change: Change | null;
}

export interface DashboardAdmin {
  /** ISO time the numbers were read (shown as "Updated hh:mm IST") */
  readAt: string;
  students: (Kpi & { newInPeriod: number }) | null;
  active: Kpi | null;
  mocks: Kpi | null;
  pro: Kpi | null;
  /** ₹ this IST calendar month, net of refunds (live PRO_PLAN) */
  paidThisMonth: number | null;
  chart: { dayKeys: string[]; active: number[]; signups: number[]; finding: string } | null;
  recent: Array<{ sentence: string; at: string }> | null;
  feedback: { average: number | null; count: number } | null;
}

export async function getAdminBlock(period: PeriodDays): Promise<DashboardAdmin> {
  return cachedComplete(["admin-dashboard", "admin", String(period), "v1"], async () => {
    const value = await adminUncached(period);
    const complete = [value.students, value.active, value.mocks, value.pro, value.paidThisMonth, value.chart, value.recent, value.feedback].every((v) => v !== null);
    return { value, complete };
  });
}

/** the running deployment's short SHA (read per request — never cached) */
export function liveVersion(): string {
  return deployedVersion();
}

async function readAccounts(sb: Sb): Promise<AccountRow[] | null> {
  const out: AccountRow[] = [];
  for (let page = 1; page <= USERS_MAX_PAGES; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    if (error) {
      logRead("auth.users", error.code ?? null);
      return null;
    }
    const users = data?.users ?? [];
    // RBAC-FIX R-A: team = Owner or an active role (team tables), never app_metadata; a failed read fails this tile
    const team = await teamRolesOf(users.map((u) => u.id));
    if (!team) {
      logRead("team_roles_of", null);
      return null;
    }
    for (const u of users) out.push({ id: u.id, createdAt: u.created_at, test: isTestAccount(u.email), team: team.has(u.id) });
    if (users.length < USERS_PER_PAGE) return out;
  }
  logRead("auth.users", "TRUNCATED");
  return null;
}

async function adminUncached(period: PeriodDays): Promise<DashboardAdmin> {
  const sb: Sb = createAdminServerSupabaseClient();
  const now = new Date();
  const b = periodBounds(now, period);
  const since = b.prevStart.toISOString();
  // a mock started up to a day before the previous period can still be completed inside it
  const mockSince = new Date(b.prevStart.getTime() - DAY).toISOString();
  const monthIso = istMonthStart(now).toISOString();
  const today = istDay(now);
  const weekAgo = istDay(now.getTime() - 6 * DAY);

  const [accounts, attempts, answers, sessions, progress, entitlements, payments, recent, feedback] = await Promise.all([
    readAccounts(sb).catch(() => null),
    rows<{ user_id: string; started_at: string; submitted_at: string | null; status: string }>("test_attempts", (f, t) =>
      sb.from("test_attempts").select("id, user_id, started_at, submitted_at, status").gte("started_at", mockSince).order("id").range(f, t),
    ),
    rows<{ user_id: string; answered_at: string }>("practice_answers", (f, t) => sb.from("practice_answers").select("id, user_id, answered_at").gte("answered_at", since).order("id").range(f, t)),
    rows<{ user_id: string; created_at: string }>("custom_practice_sessions", (f, t) => sb.from("custom_practice_sessions").select("id, user_id, created_at").gte("created_at", since).order("id").range(f, t)),
    rows<{ user_id: string; started_at: string; updated_at: string }>("user_lesson_progress", (f, t) =>
      sb.from("user_lesson_progress").select("user_id, document_id, language, started_at, updated_at").gte("updated_at", since).order("user_id").order("document_id").order("language").range(f, t),
    ),
    rows<{ user_id: string; entitlement_type: string; is_active: boolean; starts_at: string; expires_at: string | null; revoked_at: string | null }>("user_entitlements", (f, t) =>
      sb.from("user_entitlements").select("id, user_id, entitlement_type, is_active, starts_at, expires_at, revoked_at").in("entitlement_type", [...PRO_TYPES]).order("id").range(f, t),
    ),
    rows<{ amount: number; refund_amount: number | null; captured_at: string | null; payment_orders: { user_id: string | null } | Array<{ user_id: string | null }> | null }>("payment_transactions", (f, t) =>
      sb
        .from("payment_transactions")
        .select("id, amount, refund_amount, captured_at, payment_orders!inner(user_id, gateway_mode, order_type)")
        .in("status", ["SUCCESS", "REFUNDED"])
        .gte("captured_at", monthIso)
        .eq("payment_orders.gateway_mode", "live")
        .eq("payment_orders.order_type", "PRO_PLAN")
        .order("id")
        .range(f, t),
    ),
    recentActivity(sb).catch(() => null),
    listFeedback(istRange(weekAgo, today)).catch(() => null),
  ]);

  const students = accounts ? summarizeStudents(accounts, b) : null;
  const excluded = students?.excluded ?? null;

  let active: DashboardAdmin["active"] = null;
  let chart: DashboardAdmin["chart"] = null;
  if (students && excluded && attempts && answers && sessions && progress) {
    const events: ActivityRow[] = [
      ...attempts.map((r) => ({ userId: r.user_id, at: r.started_at })),
      ...attempts.filter((r) => r.submitted_at).map((r) => ({ userId: r.user_id, at: r.submitted_at as string })),
      ...answers.map((r) => ({ userId: r.user_id, at: r.answered_at })),
      ...sessions.map((r) => ({ userId: r.user_id, at: r.created_at })),
      ...progress.flatMap((r) => [{ userId: r.user_id, at: r.started_at }, { userId: r.user_id, at: r.updated_at }]),
    ];
    const a = summarizeActivity(events, excluded, b);
    const ch = change(a.active, a.activePrev);
    active = { value: a.active, change: ch };
    chart = { dayKeys: b.dayKeys, active: a.activePerDay, signups: students.signupsPerDay, finding: chartFinding(a.activePerDay, students.signupsPerDay, ch, period) };
  }

  let mocks: DashboardAdmin["mocks"] = null;
  if (excluded && attempts) {
    const m = countInPeriods(
      attempts.filter((r) => r.status === "COMPLETED" && r.submitted_at).map((r) => ({ userId: r.user_id, at: r.submitted_at as string })),
      excluded,
      b,
    );
    mocks = { value: m.cur, change: change(m.cur, m.prev) };
  }

  let pro: DashboardAdmin["pro"] = null;
  if (excluded && entitlements) {
    const nowN = proMembersAt(entitlements, excluded, now, now.getTime());
    pro = { value: nowN, change: change(nowN, proMembersAt(entitlements, excluded, b.start, now.getTime())) };
  }

  let paidThisMonth: number | null = null;
  if (excluded && payments) {
    const list: PaymentRow[] = payments.map((r) => {
      const o = Array.isArray(r.payment_orders) ? r.payment_orders[0] : r.payment_orders;
      return { userId: o?.user_id ?? null, amount: Number(r.amount), refundAmount: r.refund_amount === null ? null : Number(r.refund_amount), capturedAt: r.captured_at };
    });
    paidThisMonth = netPaidThisMonth(list, excluded, now);
  }

  // the feedback page's own average; a read at the page bound could be cut short → not available
  const fb = feedback && feedback.length < FEEDBACK_ADMIN_LIMIT ? { average: summarizeFeedback(feedback).averageRating, count: feedback.length } : null;

  return {
    readAt: now.toISOString(),
    students: students ? { value: students.realTotal, newInPeriod: students.newInPeriod, change: change(students.realTotal, students.atStart) } : null,
    active,
    mocks,
    pro,
    paidThisMonth,
    chart,
    recent,
    feedback: fb,
  };
}

/**
 * The last RECENT_LIMIT audit events as plain sentences. Hidden (server-side WHERE, never selected or shown): QA
 * test accounts (every domain of ADMIN-UX-13's TEST_ACCOUNT_DOMAINS), gate actors ("gate:…") and rows without a person
 * (actor_id null — scripts / system). REVIEW-STUDENT-FIXPACK: the question "viewed" marks (QF_REVIEW_VIEWED, one per
 * question a reviewer opens) are not activity either. RBAC-FIX: team changes (TEAM_*) are the Owner's Activity tab
 * only — never on the shared dashboard.
 */
async function recentActivity(sb: Sb): Promise<DashboardAdmin["recent"]> {
  let q = sb.from("admin_audit_logs").select("action_type, actor_id, created_at");
  for (const d of TEST_ACCOUNT_DOMAINS) q = q.not("actor_email", "like", `%${d}`);
  const { data, error } = await q.not("actor_email", "like", "gate:%").not("actor_id", "is", null).neq("action_type", REVIEW_VIEWED_ACTION).not("action_type", "like", "TEAM\\_%").order("created_at", { ascending: false }).limit(RECENT_LIMIT);
  if (error) {
    logRead("admin_audit_logs", error.code);
    return null;
  }
  const actorIds = [...new Set((data ?? []).map((r) => r.actor_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const p = await sb.from("user_profiles").select("id, full_name").in("id", actorIds);
    if (p.error) logRead("user_profiles", p.error.code);
    for (const r of p.data ?? []) {
      const first = String(r.full_name ?? "").trim().split(/\s+/)[0];
      if (first) names.set(r.id, first);
    }
  }
  return (data ?? []).map((r) => ({ sentence: auditSentence(humanAction(r.action_type), r.actor_id ? (names.get(r.actor_id) ?? null) : null), at: r.created_at }));
}
