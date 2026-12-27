import "server-only";
import { quarantinedClient, type QuarantinedRow } from "@/lib/supabase/quarantine";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { MOCK_KINDS, isAttemptDecision, type AttemptDecision, type MockKind } from "@/lib/mocks/rules";

/**
 * MOCK-RULES 2a (migration 193) — every database read / call of the 2a rules, in ONE place:
 *   mock_templates.mock_kind / daily_weekday, test_attempts.is_practice, access_settings.free_limits_enabled,
 *   fn_mock_attempt_decision(s) / fn_free_limited / fn_start_topic_test (service_role, the user id from the server
 *   session), fn_set_free_limits_enabled (the OWNER's own session: the database checks fn_is_owner + MFA and writes
 *   the audit row). Every answer is parsed into fixed values; anything unexpected fails closed (null / false).
 *
 * TYPES-1:C-MOCK-RULES-193 — QUARANTINED until migration 193 is applied and `npm run db:types` lists its columns and
 * functions (register: docs/reports/types/TYPES1_ESCAPES.json); then this file switches to the typed client and the
 * entry goes.
 */
const TAG = "TYPES-1:C-MOCK-RULES-193" as const;
const admin = () => quarantinedClient(createAdminServerSupabaseClient(), TAG);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MockKindInfo = { kind: MockKind; weekday: number | null };
const kindOf = (t: QuarantinedRow): MockKindInfo | null => {
  const k = t?.mock_kind;
  if (!(MOCK_KINDS as readonly string[]).includes(k)) return null;
  const w = Number(t?.daily_weekday);
  return { kind: k as MockKind, weekday: Number.isInteger(w) && w >= 1 && w <= 7 ? w : null };
};
const one = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);

export class MockRulesService {
  /** the kind of a mock (its template's real field); null when unknown */
  static async kindOf(mockId: string): Promise<MockKindInfo | null> {
    if (!UUID.test(mockId)) return null;
    const { data, error } = await admin().from("mock_tests").select("id, mock_templates(mock_kind, daily_weekday)").eq("id", mockId).maybeSingle();
    if (error || !data) return null;
    return kindOf(one(data.mock_templates));
  }

  /** kinds of several mocks (missing / unknown left out) */
  static async kindsOf(mockIds: string[]): Promise<Map<string, MockKindInfo>> {
    const ids = [...new Set(mockIds.filter((x) => UUID.test(x)))];
    const out = new Map<string, MockKindInfo>();
    if (ids.length === 0) return out;
    const { data, error } = await admin().from("mock_tests").select("id, mock_templates(mock_kind, daily_weekday)").in("id", ids);
    if (error || !Array.isArray(data)) return out;
    for (const r of data) {
      const k = kindOf(one(r.mock_templates));
      if (k) out.set(String(r.id), k);
    }
    return out;
  }

  /** kinds of templates by template id (missing / unknown left out) */
  static async templateKinds(templateIds: string[]): Promise<Map<string, MockKindInfo>> {
    const ids = [...new Set(templateIds.filter((x) => UUID.test(x)))];
    const out = new Map<string, MockKindInfo>();
    if (ids.length === 0) return out;
    const { data, error } = await admin().from("mock_templates").select("id, mock_kind, daily_weekday").in("id", ids);
    if (error || !Array.isArray(data)) return out;
    for (const r of data) {
      const k = kindOf(r);
      if (k) out.set(String(r.id), k);
    }
    return out;
  }

  /** what the database would answer to a start now (read-only); null when it cannot be read */
  static async decision(userId: string, mockId: string): Promise<AttemptDecision | null> {
    if (!UUID.test(userId) || !UUID.test(mockId)) return null;
    const { data, error } = await admin().rpc("fn_mock_attempt_decision", { p_user: userId, p_mock: mockId });
    return !error && isAttemptDecision(data) ? data : null;
  }

  /** the same for a list of mocks (at most 200) */
  static async decisions(userId: string, mockIds: string[]): Promise<Map<string, AttemptDecision>> {
    const ids = [...new Set(mockIds.filter((x) => UUID.test(x)))].slice(0, 200);
    const out = new Map<string, AttemptDecision>();
    if (!UUID.test(userId) || ids.length === 0) return out;
    const { data, error } = await admin().rpc("fn_mock_attempt_decisions", { p_user: userId, p_mocks: ids });
    if (error || !Array.isArray(data)) return out;
    for (const r of data) if (isAttemptDecision(r?.decision)) out.set(String(r.mock_id), r.decision);
    return out;
  }

  /** FREE_LIMITS_ENABLED as stored (false when it cannot be read) */
  static async freeLimitsEnabled(): Promise<boolean> {
    return (await MockRulesService.freeLimitsState()) === true;
  }

  /** the switch for the admin page: null = it could not be read */
  static async freeLimitsState(): Promise<boolean | null> {
    const { data, error } = await admin().from("access_settings").select("free_limits_enabled").eq("id", true).maybeSingle();
    if (error || !data || typeof data.free_limits_enabled !== "boolean") return null;
    return data.free_limits_enabled;
  }

  /** the switch is ON and this student has no Pro (display only; the database enforces) */
  static async isFreeLimited(userId: string): Promise<boolean> {
    if (!UUID.test(userId)) return false;
    const { data, error } = await admin().rpc("fn_free_limited", { p_user: userId });
    return !error && data === true;
  }

  /** the practice attempts of a mock (never ranked); null when they cannot be read (callers omit rank data) */
  static async practiceAttemptIds(mockId: string): Promise<Set<string> | null> {
    if (!UUID.test(mockId)) return null;
    const { data, error } = await admin().from("test_attempts").select("id").eq("mock_test_id", mockId).eq("is_practice", true);
    if (error || !Array.isArray(data)) return null;
    return new Set(data.map((r: QuarantinedRow) => String(r.id)));
  }

  /** is this attempt a practice attempt (null when unknown) */
  static async isPractice(attemptId: string): Promise<boolean | null> {
    if (!UUID.test(attemptId)) return null;
    const { data, error } = await admin().from("test_attempts").select("is_practice").eq("id", attemptId).maybeSingle();
    return error || !data ? null : data.is_practice === true;
  }

  /** one student's submitted attempts of a mock, oldest first (the "Your attempts" list); null when unreadable */
  static async myAttempts(userId: string, mockId: string): Promise<Array<{ id: string; at: string; practice: boolean; score: number | null }> | null> {
    if (!UUID.test(userId) || !UUID.test(mockId)) return null;
    const { data, error } = await admin()
      .from("test_attempts")
      .select("id, started_at, submitted_at, status, is_practice, test_results(total_score)")
      .eq("user_id", userId)
      .eq("mock_test_id", mockId)
      .order("started_at", { ascending: true });
    if (error || !Array.isArray(data)) return null;
    return data
      .filter((a: QuarantinedRow) => a.submitted_at !== null || ["submitted", "auto_submitted", "completed", "evaluated"].includes(a.status))
      .map((a: QuarantinedRow) => {
        const s = Number(one(a.test_results)?.total_score);
        return { id: String(a.id), at: String(a.submitted_at || a.started_at), practice: a.is_practice === true, score: Number.isFinite(s) ? s : null };
      });
  }

  /** the title of another PYQ paper of the exam this student already started (the PYQ lock box) */
  static async takenPyqTitle(userId: string, mockId: string): Promise<string | null> {
    if (!UUID.test(userId) || !UUID.test(mockId)) return null;
    const { data: me } = await admin().from("mock_tests").select("mock_templates(exam_id)").eq("id", mockId).maybeSingle();
    const exam = one(me?.mock_templates)?.exam_id;
    if (!exam) return null;
    const { data } = await admin()
      .from("test_attempts")
      .select("started_at, mock_tests!inner(id, title, mock_templates!inner(exam_id, mock_kind))")
      .eq("user_id", userId)
      .eq("mock_tests.mock_templates.exam_id", exam)
      .eq("mock_tests.mock_templates.mock_kind", "PYQ")
      .neq("mock_test_id", mockId)
      .order("started_at", { ascending: true })
      .limit(1);
    const t = Array.isArray(data) ? one(data[0]?.mock_tests)?.title : null;
    return typeof t === "string" && t.trim() ? t.trim().slice(0, 120) : null;
  }

  /** how many published mocks the series (template + medium) has — for "See Pro to take all N mocks." */
  static async seriesCount(mockId: string): Promise<number | null> {
    if (!UUID.test(mockId)) return null;
    const { data: m } = await admin().from("mock_tests").select("template_id, medium").eq("id", mockId).maybeSingle();
    if (!m?.template_id) return null;
    let query = admin().from("mock_tests").select("id", { count: "exact", head: true }).eq("template_id", m.template_id).eq("status", "published");
    query = m.medium ? query.eq("medium", m.medium) : query.is("medium", null);
    const { count, error } = await query;
    return error || typeof count !== "number" ? null : count;
  }

  /**
   * A Topic Test start (the exam diagnostic is not one). OK records it (a reload of the same topic within 2 minutes is
   * the same start); TOPIC_LIMIT = the 4th of the IST day for a Free-limited student (nothing recorded). null = the
   * database could not be asked: the caller serves nothing (fails closed).
   */
  static async startTopicTest(userId: string, topicId: string): Promise<{ decision: "OK" | "TOPIC_LIMIT"; used: number; limit: number | null } | null> {
    if (!UUID.test(userId) || !UUID.test(topicId)) return null;
    const { data, error } = await admin().rpc("fn_start_topic_test", { p_user: userId, p_topic: topicId });
    if (error || !data || (data.decision !== "OK" && data.decision !== "TOPIC_LIMIT")) return null;
    const used = Number(data.used);
    const limit = data.limit === null || data.limit === undefined ? null : Number(data.limit);
    return { decision: data.decision, used: Number.isFinite(used) ? used : 0, limit: limit !== null && Number.isFinite(limit) ? limit : null };
  }

  /**
   * The owner-only switch, called with the OWNER'S OWN session client (never the service role): the database refuses
   * anyone but the Owner with MFA (NOT_OWNER) and writes one admin_audit_logs row per change.
   */
  static async setFreeLimits(sessionClient: unknown, enabled: boolean): Promise<{ ok: true; changed: boolean; enabled: boolean } | { ok: false; code: "NOT_OWNER" | "FAILED" }> {
    try {
      const { data, error } = await quarantinedClient(sessionClient, TAG).rpc("fn_set_free_limits_enabled", { p_enabled: enabled });
      if (error) return { ok: false, code: /NOT_OWNER/.test(String(error.message)) ? "NOT_OWNER" : "FAILED" };
      if (!data || data.ok !== true || typeof data.enabled !== "boolean") return { ok: false, code: "FAILED" };
      return { ok: true, changed: data.changed === true, enabled: data.enabled };
    } catch {
      return { ok: false, code: "FAILED" };
    }
  }
}
