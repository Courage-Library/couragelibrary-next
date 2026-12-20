/**
 * COURAGE LIBRARY — SYLLABUS INTAKE SERVICE (CA-2, CONTENT-ARCH-1 §B)
 *
 * Paste (contract v3 — SYLLABUS-PROMPT-2 — or v2) → validate (lib/syllabus/intake-contract.ts) → match to the master tree (lib/syllabus/tree-matcher.ts) →
 * staging (fn_syllabus_intake_create) → the owner decides every item (fn_syllabus_intake_decide: LINK / ALIAS /
 * APPROVE_NEW / IGNORE / OUTLINE; INTAKE-ASSIST-1: fn_syllabus_intake_bulk + _bulk_undo for the guided steps) → one DRAFT
 * syllabus version (fn_syllabus_intake_import, with the owner's source check) → the existing editor + publish.
 *
 * INVARIANTS:
 * - Server-only; the service-role client after the canonical admin guard. ADMIN ONLY: decisions write the master tree
 *   (aliases, new nodes), which is admin-only (SEC-1B Q1).
 * - Nothing is created silently: the database refuses EXACT / ALIAS claims that are not under the matched parent and
 *   writes every decision's audit row in the same transaction.
 */
import { guardAdminAction } from "@/lib/auth/require-admin";
import { QA_RUN_SLUG_LIKE } from "@/lib/qa/fixtures";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import type { Json } from "@/types/database";
import { SOURCE_URL_RE, validateIntakePayload, type IntakeError, type IntakeLevel, type IntakeOrigin, type IntakeStats } from "@/lib/syllabus/intake-contract";
import { matchIntake, matchSummary, type MatchCandidate, type MatchStatus } from "@/lib/syllabus/tree-matcher";
import { extractJson } from "@/lib/prompts/paste-extract";
import {
  INTAKE_BULK_ACTIONS,
  INTAKE_BULK_MAX,
  INTAKE_CLOSED_MESSAGE,
  INTAKE_NEW_CLOSED,
  INTAKE_DECISIONS,
  INTAKE_SOURCE_CHECKS,
  type IntakeBatchView,
  type IntakeBulkAction,
  type IntakeDecision,
  type IntakeItemView,
  type IntakeNodeOption,
  type IntakeSessionView,
  type IntakeSourceCheck,
} from "@/lib/syllabus/intake-types";

export { INTAKE_DECISIONS, type IntakeDecision, type IntakeItemView, type IntakeNodeOption, type IntakeSessionView };

export type IntakeResult<T> = { success: true; data: T } | { success: false; code: string; error: string; errors?: IntakeError[] };

export interface CreateIntakeInput {
  examId: string;
  cycleId: string | null;
  tier: string | null;
  /** SYLLABUS-PROMPT-2: optional (v3); a v2 paste carries its own official link and date */
  referenceUrl: string | null;
  json: string;
}

interface Ctx {
  userId: string | null;
  userEmail: string;
  supabase: AppSupabaseClient;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const fail = <T>(code: string, error: string, errors?: IntakeError[]): IntakeResult<T> => ({ success: false, code, error, ...(errors ? { errors } : {}) });

/** Database messages → admin messages (the rule text after the prefix; never ids or SQL). */
export function mapIntakeDbError(error: { code?: string; message?: string } | null | undefined): { code: string; error: string } {
  const msg = error?.message || "";
  // EXAM-INTAKE-1 E2: the exam-by-exam functions (154) speak "EXAM_INTAKE:"
  for (const prefix of ["SYLLABUS_INTAKE:", "EXAM_INTAKE:", "TAXONOMY_RULE:"]) {
    if (msg.includes(prefix)) return { code: prefix === "TAXONOMY_RULE:" ? "TAXONOMY_RULE" : "INTAKE_RULE", error: msg.slice(msg.indexOf(prefix) + prefix.length).trim().replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "…") };
  }
  if (error?.code === "23505") return { code: "DUPLICATE", error: "A node with this name or slug already exists here." };
  return { code: "DB_ERROR", error: "The intake change could not be saved." };
}

async function ctx(): Promise<Ctx | null> {
  const auth = await guardAdminAction({ permission: "syllabus.intake" });
  if (!auth.ok) return null;
  return { userId: auth.userId || null, userEmail: auth.userEmail || "unknown", supabase: createAdminServerSupabaseClient() };
}

export class SyllabusIntakeService {
  /** Validates, matches and stores one pasted intake; nothing touches the master tree or a syllabus yet. */
  static async create(input: CreateIntakeInput): Promise<IntakeResult<{ sessionId: string; stats: IntakeStats; summary: Record<MatchStatus, number> }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    // SYLLABUS-V3-CLOSE: no new v2 / v3 intake, whatever the caller (before any read or write)
    if (INTAKE_NEW_CLOSED) return fail("CLOSED", INTAKE_CLOSED_MESSAGE);
    if (!isUuid(input.examId) || (input.cycleId !== null && !isUuid(input.cycleId))) return fail("VALIDATION", "Choose the exam and cycle again.");
    const [examRes, cycleRes] = await Promise.all([
      c.supabase.from("exams").select("id, slug").eq("id", input.examId).maybeSingle(),
      input.cycleId ? c.supabase.from("exam_cycles").select("id, cycle_year, exam_id").eq("id", input.cycleId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);
    if (examRes.error || !examRes.data) return fail("NOT_FOUND", "Exam not found.");
    if (input.cycleId && (!cycleRes.data || cycleRes.data.exam_id !== input.examId)) return fail("VALIDATION", "The cycle does not belong to the exam.");
    // GEN-CHECK-1: the same tolerant extraction as the wizard (fences / notes around the JSON removed; nothing inside guessed)
    const x = extractJson(input.json);
    if (!x.ok) return fail("VALIDATION", x.message);
    const v = validateIntakePayload(x.data, { examSlug: examRes.data.slug, cycleYear: cycleRes.data?.cycle_year ?? null, tier: input.tier || null });
    if (!v.ok) return fail("VALIDATION", "The pasted syllabus has errors.", v.errors);
    const reference = input.referenceUrl?.trim() || null;
    if (reference && !SOURCE_URL_RE.test(reference)) return fail("VALIDATION", "The reference link must be an https:// link.");

    const [nodesRes, aliasRes] = await Promise.all([
      c.supabase.from("canonical_taxonomy_nodes").select("id, parent_id, node_type, name, name_hi, is_active").in("node_type", ["SUBJECT", "TOPIC", "SUBTOPIC", "CONCEPT"]).not("slug", "like", QA_RUN_SLUG_LIKE), // QA-FIXTURE-EXCLUSION
      c.supabase.from("taxonomy_node_aliases").select("node_id, normalized_alias"),
    ]);
    if (nodesRes.error || aliasRes.error) return fail("DB_ERROR", "Could not load the master tree.");
    const matched = matchIntake(
      v.items,
      (nodesRes.data || []).map((n) => ({ id: n.id, parentId: n.parent_id, nodeType: n.node_type, name: n.name, nameHi: n.name_hi, isActive: n.is_active })),
      (aliasRes.data || []).map((a) => ({ nodeId: a.node_id, normalized: a.normalized_alias }))
    );
    const { data, error } = await c.supabase.rpc("fn_syllabus_intake_create", {
      p_exam_id: input.examId,
      p_exam_cycle_id: input.cycleId as string,
      p_tier: (input.tier || null) as string,
      p_source_url: (v.header.source_url ?? reference) as string,
      p_as_of: v.header.as_of as string,
      p_payload: v.payload as Json,
      // plain JSON (strings / numbers / booleans / null / arrays): a round trip gives the Json value the RPC takes
      p_items: JSON.parse(JSON.stringify(matched)) as Json,
      p_actor_id: c.userId as string,
      p_actor_email: c.userEmail,
    });
    if (error || !data) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    return { success: true, data: { sessionId: data, stats: v.stats, summary: matchSummary(matched) } };
  }

  /**
   * CA-4 ruling 1: the wizard needs a cycle ({{CYCLE}} in the SYLLABUS prompt). Adds THIS year's cycle (Asia/Kolkata) to
   * an exam that has none — status "upcoming", no dates. Audited (EXAM_CYCLE_CREATE); if the audit row cannot be
   * written the cycle is removed again, so no cycle exists without its audit.
   */
  static async addCurrentCycle(examId: string): Promise<IntakeResult<{ cycleId: string; year: number }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(examId)) return fail("VALIDATION", "Choose the exam again.");
    const year = Number(new Intl.DateTimeFormat("en-IN", { year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date()));
    const [exam, existing] = await Promise.all([
      c.supabase.from("exams").select("id").eq("id", examId).maybeSingle(),
      c.supabase.from("exam_cycles").select("id").eq("exam_id", examId).limit(1),
    ]);
    if (exam.error || existing.error) return fail("DB_ERROR", "Could not load the exam.");
    if (!exam.data) return fail("NOT_FOUND", "Exam not found.");
    if ((existing.data || []).length) return fail("VALIDATION", "This exam already has a cycle; choose it in the list.");
    const { data, error } = await c.supabase.from("exam_cycles").insert({ exam_id: examId, cycle_year: year, status: "upcoming" }).select("id").single();
    if (error || !data) return fail(error?.code === "23505" ? "DUPLICATE" : "DB_ERROR", error?.code === "23505" ? `The ${year} cycle already exists.` : "The cycle could not be added.");
    const audit = await c.supabase.from("admin_audit_logs").insert({
      actor_id: c.userId,
      actor_email: c.userEmail,
      action_type: "EXAM_CYCLE_CREATE",
      target_entity: "exam_cycle",
      target_id: data.id,
      old_value: null,
      new_value: { exam_id: examId, cycle_year: year, status: "upcoming", source: "syllabus intake wizard" },
      reason: "syllabus intake: the exam had no cycle",
    });
    if (audit.error) {
      await c.supabase.from("exam_cycles").delete().eq("id", data.id);
      return fail("DB_ERROR", "The cycle could not be added (audit failed); nothing was changed.");
    }
    return { success: true, data: { cycleId: data.id, year } };
  }

  static async list(): Promise<IntakeResult<IntakeSessionView[]>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    const { data, error } = await c.supabase
      .from("syllabus_intake_sessions")
      .select("id, exam_id, tier, source_url, as_of_date, based_on, contract_version, status, imported_version_id, created_at, exam:exams(title), cycle:exam_cycles(cycle_year)")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return fail("DB_ERROR", "Could not load the intakes.");
    return { success: true, data: (data || []).map(toSession) };
  }

  static async get(sessionId: string): Promise<IntakeResult<{ session: IntakeSessionView; items: IntakeItemView[]; nodes: IntakeNodeOption[]; lastBatch: IntakeBatchView | null }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(sessionId)) return fail("NOT_FOUND", "Intake not found.");
    const [s, items, nodes, batch] = await Promise.all([
      c.supabase
        .from("syllabus_intake_sessions")
        .select("id, exam_id, tier, source_url, as_of_date, based_on, contract_version, status, imported_version_id, created_at, exam:exams(title), cycle:exam_cycles(cycle_year)")
        .eq("id", sessionId)
        .maybeSingle(),
      // ROW-LIMIT-FIX: every item of the session, in pages of 1,000; a cut-short read is a DB_ERROR (below)
      pageAll((from, to) => c.supabase
        .from("syllabus_intake_items")
        .select("id, parent_item_id, item_key, level, position, raw_name, raw_name_hi, aliases, marks, questions, weightage_tier, origin, avg_questions, duration_minutes, negative_marking, uncertain, uncertain_reason, extra_headings, match_status, matched_node_id, candidates, decision, decision_node_id")
        .eq("session_id", sessionId)
        .order("id")
        .range(from, to)),
      c.supabase.from("canonical_taxonomy_nodes").select("id, parent_id, node_type, name, hierarchy_path").eq("is_active", true).in("node_type", ["SUBJECT", "TOPIC", "SUBTOPIC", "CONCEPT"]).not("slug", "like", QA_RUN_SLUG_LIKE), // QA-FIXTURE-EXCLUSION
      // INTAKE-ASSIST-1: the newest bulk action that is not undone yet (the one "Undo" reverts)
      c.supabase
        .from("syllabus_intake_batches")
        .select("id, action, item_ids, created_node_ids, created_at")
        .eq("session_id", sessionId)
        .is("undone_at", null)
        .order("seq", { ascending: false })
        .limit(1),
    ]);
    if (s.error || items.error || nodes.error || batch.error) return fail("DB_ERROR", "Could not load the intake.");
    if (items.truncated) return fail("DB_ERROR", "This intake has more items than can be loaded at once; nothing is shown cut short.");
    const b = (batch.data || [])[0];
    if (!s.data) return fail("NOT_FOUND", "Intake not found.");
    const order = (k: string) => k.split(".").map((p) => p.slice(0, 1) + p.slice(1).padStart(4, "0")).join(".");
    return {
      success: true,
      data: {
        session: toSession(s.data),
        items: (items.data || [])
          .map((r) => ({
            id: r.id,
            parentId: r.parent_item_id,
            key: r.item_key,
            level: r.level as IntakeLevel,
            position: r.position,
            name: r.raw_name,
            nameHi: r.raw_name_hi,
            aliases: r.aliases || [],
            marks: r.marks,
            questions: r.questions,
            weightageTier: r.weightage_tier,
            origin: (r.origin as IntakeOrigin | null) ?? null,
            avgQuestions: r.avg_questions,
            durationMinutes: r.duration_minutes,
            negativeMarking: r.negative_marking,
            uncertain: r.uncertain,
            uncertainReason: r.uncertain_reason,
            headings: r.extra_headings || [],
            matchStatus: r.match_status as MatchStatus,
            matchedNodeId: r.matched_node_id,
            candidates: Array.isArray(r.candidates) ? r.candidates.map(toCandidate).filter((x): x is MatchCandidate => x !== null) : [],
            decision: (r.decision as IntakeDecision | null) ?? null,
            decisionNodeId: r.decision_node_id,
          }))
          .sort((a, b) => order(a.key).localeCompare(order(b.key))),
        nodes: (nodes.data || []).map((n) => ({ id: n.id, parentId: n.parent_id, nodeType: n.node_type, name: n.name, path: n.hierarchy_path })),
        lastBatch: b ? { id: b.id, action: b.action as IntakeBulkAction, count: (b.item_ids || []).length, createdNodes: (b.created_node_ids || []).length, createdAt: b.created_at } : null,
      },
    };
  }

  static async decide(itemId: string, decision: IntakeDecision, nodeId: string | null): Promise<IntakeResult<{ nodeId: string | null }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(itemId) || !INTAKE_DECISIONS.includes(decision)) return fail("VALIDATION", "Invalid decision.");
    if ((decision === "LINK" || decision === "ALIAS") && !isUuid(nodeId)) return fail("VALIDATION", "Choose the node to link.");
    const { data, error } = await c.supabase.rpc("fn_syllabus_intake_decide", {
      p_item_id: itemId,
      p_decision: decision,
      p_node_id: (decision === "LINK" || decision === "ALIAS" ? nodeId : null) as string,
      p_actor_id: c.userId as string,
      p_actor_email: c.userEmail,
    });
    if (error || !data) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    const r = data as { node_id?: string | null };
    return { success: true, data: { nodeId: r.node_id ?? null } };
  }

  /**
   * INTAKE-ASSIST-1: one guided step for many items — one transaction, one audit row (item ids), undoable until the
   * draft is created. The database refuses anything outside the step's rule (EXACT only / subtopics only / concepts
   * only; parents first; at most 1000 items) and then keeps nothing of the batch.
   */
  static async bulk(sessionId: string, action: IntakeBulkAction, itemIds: string[]): Promise<IntakeResult<{ batchId: string; count: number; created: number }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(sessionId) || !INTAKE_BULK_ACTIONS.includes(action)) return fail("VALIDATION", "Invalid bulk action.");
    const ids = [...new Set(Array.isArray(itemIds) ? itemIds : [])];
    if (!ids.length || ids.length > INTAKE_BULK_MAX || !ids.every(isUuid)) return fail("VALIDATION", `Choose between 1 and ${INTAKE_BULK_MAX} items.`);
    const { data, error } = await c.supabase.rpc("fn_syllabus_intake_bulk", {
      p_session_id: sessionId,
      p_action: action,
      p_item_ids: ids,
      p_actor_id: c.userId as string,
      p_actor_email: c.userEmail,
    });
    if (error || !data) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    const r = data as { batch_id?: string; count?: number; created?: number };
    return { success: true, data: { batchId: String(r.batch_id || ""), count: Number(r.count || 0), created: Number(r.created || 0) } };
  }

  /** Reverts the newest bulk action of the intake (all or nothing; refused when anything changed since). */
  static async undoBulk(sessionId: string): Promise<IntakeResult<{ count: number; deleted: number }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(sessionId)) return fail("NOT_FOUND", "Intake not found.");
    const { data, error } = await c.supabase.rpc("fn_syllabus_intake_bulk_undo", { p_session_id: sessionId, p_actor_id: c.userId as string, p_actor_email: c.userEmail });
    if (error || !data) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    const r = data as { count?: number; deleted?: number };
    return { success: true, data: { count: Number(r.count || 0), deleted: Number(r.deleted || 0) } };
  }

  static async importDraft(sessionId: string, versionTag: string | null, sourceCheck: IntakeSourceCheck): Promise<IntakeResult<{ versionId: string }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(sessionId)) return fail("NOT_FOUND", "Intake not found.");
    // INTAKE-ASSIST-1 step 6: the owner's check of the notification is required (recorded; UNVERIFIABLE marks the paper uncertain)
    if (!INTAKE_SOURCE_CHECKS.includes(sourceCheck)) return fail("VALIDATION", "Confirm whether you verified the notification first.");
    if (versionTag && !/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/.test(versionTag)) return fail("VALIDATION", 'The version tag must be lower-case letters, digits, "-" or ".".');
    const { data, error } = await c.supabase.rpc("fn_syllabus_intake_import", {
      p_session_id: sessionId,
      p_version_tag: (versionTag || null) as string,
      p_actor_id: c.userId as string,
      p_actor_email: c.userEmail,
      p_source_check: sourceCheck,
    });
    if (error || !data) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    return { success: true, data: { versionId: String((data as { version_id?: string }).version_id || "") } };
  }

  static async discard(sessionId: string): Promise<IntakeResult<{ id: string }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(sessionId)) return fail("NOT_FOUND", "Intake not found.");
    const { error } = await c.supabase.rpc("fn_syllabus_intake_discard", { p_session_id: sessionId, p_actor_id: c.userId as string, p_actor_email: c.userEmail });
    if (error) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    return { success: true, data: { id: sessionId } };
  }
}

/** One stored candidate ({ node_id, name, score, reason }); anything malformed is dropped. */
function toCandidate(j: Json): MatchCandidate | null {
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const { node_id, name, score, reason } = j as { [k: string]: Json | undefined };
  if (typeof node_id !== "string" || typeof name !== "string" || typeof score !== "number") return null;
  return { node_id, name, score, reason: reason === "WORDS" ? "WORDS" : "SIMILAR" };
}

interface SessionRow {
  id: string;
  exam_id: string;
  tier: string | null;
  source_url: string | null;
  as_of_date: string | null;
  based_on: string | null;
  contract_version: number;
  status: string;
  imported_version_id: string | null;
  created_at: string;
  exam: { title: string } | null;
  cycle: { cycle_year: number } | null;
}

function toSession(r: SessionRow): IntakeSessionView {
  return {
    id: r.id,
    examId: r.exam_id,
    examTitle: r.exam?.title ?? "Exam",
    cycleYear: r.cycle?.cycle_year ?? null,
    tier: r.tier,
    sourceUrl: r.source_url,
    asOf: r.as_of_date,
    basedOn: r.based_on,
    contractVersion: r.contract_version,
    status: r.status as IntakeSessionView["status"],
    importedVersionId: r.imported_version_id,
    createdAt: r.created_at,
  };
}
