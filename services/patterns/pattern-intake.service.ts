/**
 * PATTERN-INTAKE-1 P2 ("Pattern from AI", Mock Tests › Patterns): the screen data and the create call. The same people
 * who may create a pattern by hand (admin + staff, createPatternAction) may use it — no change to who creates patterns.
 * Every method guards first, then reads with the service role (draft exams included; the internal QA category never).
 * The paste is checked here (checkPatternPaste, the same checker the screen runs live) and AGAIN by
 * fn_exam_pattern_intake_create (migration 157), which creates the stage patterns INACTIVE + their sections + the
 * selection process as a DRAFT in one transaction, audited. Nothing is activated here.
 */
import "server-only";
import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import type { Json } from "@/types/database";
import { pageAll } from "@/lib/supabase/page-all";
import { extractJson } from "@/lib/prompts/paste-extract";
import { renderTemplate } from "@/lib/prompts/template";
import { patternPromptValues } from "@/lib/prompts/pattern-prompt";
import { checkPatternPaste, type PatternIssue, type PatternSubject } from "@/lib/patterns/pattern-intake-contract";
import { AdminService } from "@/services/admin.service";
import { PromptTemplateService } from "@/services/prompts/prompt-template.service";

export type PatternIntakeResult<T> = { success: true; data: T } | { success: false; code: string; error: string; errors?: PatternIssue[] };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const fail = <T>(code: string, error: string, errors?: PatternIssue[]): PatternIntakeResult<T> => ({ success: false, code, error, ...(errors ? { errors } : {}) });

interface Ctx {
  userId: string | null;
  userEmail: string;
  db: AppSupabaseClient;
}

async function ctx(): Promise<Ctx | null> {
  const auth = await guardAdminAction({ permission: "mocks.edit" }); // = createPatternAction
  if (!auth.ok) return null;
  return { userId: auth.userId || null, userEmail: auth.userEmail || "unknown", db: createAdminServerSupabaseClient() };
}

export interface IntakeExamOption {
  id: string;
  title: string;
  slug: string;
  isActive: boolean;
}

export interface IntakeCycleOption {
  id: string;
  examId: string;
  year: number;
  status: string;
}

export interface PatternIntakeSelected {
  exam: IntakeExamOption;
  cycle: IntakeCycleOption;
  /** the ACTIVE master SUBJECT nodes (name + aliases): the only names a section may use */
  subjects: PatternSubject[];
  /** the tiers the chosen cycle already has (left out of the answer; refused if pasted) */
  existingTiers: string[];
  prompt: string;
  promptSource: "db" | "code";
  promptVersion: number | null;
}

export interface PatternIntakeScreen {
  exams: IntakeExamOption[];
  cycles: IntakeCycleOption[];
  selected: PatternIntakeSelected | null;
}

export interface PatternIntakeCreated {
  patterns: { id: string; tier: string; uncertain: boolean }[];
  sections: number;
  selectionStages: number;
}

/** the database refusals (fn_exam_pattern_intake_create, the selection stages, grants) as plain text; never raw SQL */
function mapCreateError(error: { code?: string; message?: string } | null): { code: string; error: string } {
  const m = String(error?.message || "");
  const own = m.match(/PATTERN_INTAKE: (.+)$/);
  if (own) return { code: error?.code === "23505" ? "CONFLICT" : "VALIDATION", error: own[1].slice(0, 300) };
  if (/SELECTION|exam_selection_stages/i.test(m)) return { code: "VALIDATION", error: "The selection process was refused. Check its stages (kind, nature, paper) and paste again." };
  if (error?.code === "23505") return { code: "CONFLICT", error: "This cycle already has one of these tiers. Edit it in Mock Tests › Patterns." };
  if (error?.code === "42501") return { code: "FORBIDDEN", error: "You do not have permission to perform this action." };
  return { code: "DB_ERROR", error: "Could not create the pattern. Nothing was saved; try again." };
}

export class PatternIntakeService {
  /** The screen: every exam (active + draft) and its cycles; with an exam + cycle chosen, the prompt and the check context. */
  static async screen(examId: string | null, cycleId: string | null): Promise<PatternIntakeResult<PatternIntakeScreen>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    const [cats, cyclesRes] = await Promise.all([
      AdminService.getAdminCategories({ includeDrafts: true }), // ADMIN-DRAFT-EXAMS: draft exams too; never the internal QA category
      pageAll<{ id: string; exam_id: string; cycle_year: number; status: string }>((from, to) =>
        c.db.from("exam_cycles").select("id, exam_id, cycle_year, status").neq("status", "archived").order("cycle_year", { ascending: false }).order("id").range(from, to),
      ),
    ]);
    if (cyclesRes.error || cyclesRes.truncated) return fail("DB_ERROR", "Could not load the exam cycles.");
    const exams: IntakeExamOption[] = cats.map((e) => ({ id: e.id, title: e.title, slug: e.slug, isActive: e.isActive }));
    const examIds = new Set(exams.map((e) => e.id));
    const cycles: IntakeCycleOption[] = cyclesRes.data.filter((y) => examIds.has(y.exam_id)).map((y) => ({ id: y.id, examId: y.exam_id, year: y.cycle_year, status: y.status }));
    if (!examId || !cycleId) return { success: true, data: { exams, cycles, selected: null } };
    if (!isUuid(examId) || !isUuid(cycleId)) return fail("NOT_FOUND", "Choose the exam and the cycle again.");
    const exam = exams.find((e) => e.id === examId);
    const cycle = cycles.find((y) => y.id === cycleId);
    if (!exam) return fail("NOT_FOUND", "Exam not found.");
    if (!cycle || cycle.examId !== exam.id) return fail("NOT_FOUND", "The cycle does not belong to this exam. Choose the cycle again.");

    const [subjRes, tiersRes] = await Promise.all([
      pageAll<{ id: string; name: string }>((from, to) =>
        c.db.from("canonical_taxonomy_nodes").select("id, name").eq("node_type", "SUBJECT").eq("is_active", true).order("name").order("id").range(from, to),
      ),
      c.db.from("exam_patterns").select("tier_name").eq("exam_cycle_id", cycle.id).order("tier_name"),
    ]);
    if (subjRes.error || subjRes.truncated || tiersRes.error) return fail("DB_ERROR", "Could not load the master subjects.");
    const ids = subjRes.data.map((s) => s.id);
    const aliasRes = ids.length
      ? await pageAll<{ node_id: string; alias: string }>((from, to) => c.db.from("taxonomy_node_aliases").select("node_id, alias").in("node_id", ids).order("id").range(from, to))
      : { data: [], error: null, truncated: false };
    if (aliasRes.error || aliasRes.truncated) return fail("DB_ERROR", "Could not load the master subjects.");
    const subjects: PatternSubject[] = subjRes.data.map((s) => ({ id: s.id, name: s.name, aliases: aliasRes.data.filter((a) => a.node_id === s.id).map((a) => a.alias) }));
    const existingTiers = (tiersRes.data || []).map((t) => String(t.tier_name || "")).filter(Boolean);

    const active = await PromptTemplateService.getActiveBody("PATTERN");
    if (!active) return fail("DB_ERROR", "The pattern prompt is not available.");
    const prompt = renderTemplate("PATTERN", active.body, patternPromptValues({ examName: exam.title, examSlug: exam.slug, cycleYear: cycle.year, subjects: subjects.map((s) => s.name), existingTiers }));
    return { success: true, data: { exams, cycles, selected: { exam, cycle, subjects, existingTiers, prompt, promptSource: active.source, promptVersion: active.version } } };
  }

  /** Checks the pasted answer again (server side) and creates the pattern(s) INACTIVE through fn_exam_pattern_intake_create. */
  static async create(input: { examId: string; cycleId: string; json: string }): Promise<PatternIntakeResult<PatternIntakeCreated>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    const s = await PatternIntakeService.screen(String(input.examId || ""), String(input.cycleId || ""));
    if (!s.success) return s;
    const sel = s.data.selected;
    if (!sel) return fail("VALIDATION", "Choose the exam and the cycle first.");
    const x = extractJson(String(input.json ?? ""));
    if (!x.ok) return fail("VALIDATION", x.message);
    const chk = checkPatternPaste(x.data, { examSlug: sel.exam.slug, cycleYear: sel.cycle.year, subjects: sel.subjects, existingTiers: sel.existingTiers });
    if (!chk.ok) return fail("VALIDATION", "The answer has errors.", chk.errors);
    const { data, error } = await c.db.rpc("fn_exam_pattern_intake_create", {
      p_exam_id: sel.exam.id,
      p_cycle_id: sel.cycle.id,
      p_payload: JSON.parse(JSON.stringify(chk.payload)) as Json,
      p_actor_id: c.userId as string,
      p_actor_email: c.userEmail,
    });
    if (error || !data) {
      const m = mapCreateError(error);
      return fail(m.code, m.error);
    }
    const r = data as { patterns?: { id: string; tier: string; uncertain: boolean }[]; sections?: number; selection_stages?: number };
    return { success: true, data: { patterns: r.patterns || [], sections: Number(r.sections || 0), selectionStages: Number(r.selection_stages || 0) } };
  }
}
