import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { planMockSections, planPayload, planTotals, shortFromDbError, shortMessage, unequalGroups, type MockPlanItem, type PatternSectionRow, type SectionReadiness } from "@/lib/mocks/mock-plan";
import { resolveChoice, type ChoiceResult, type ChoiceSection } from "@/lib/mocks/choice";
import { mediumErrorMessage, parseMedium } from "@/lib/mocks/medium";

/**
 * MOCK-SAFETY-1 (owner, 2026-12-06) — the ONE "mock is buildable" check and the ONE publish path.
 *   - getReadiness: a built mock → ready when its build is complete (fn_mock_build_state); not built → the plan
 *     (lib/mocks/mock-plan.ts) against fn_mock_section_counts (eligible = published, current PUBLISHED version with a
 *     valid key, the mock's exam, the section's root subject — the rule of migration 160)
 *   - publish: fn_mock_publish = build (all-or-nothing, locked) + status published + audit, one transaction
 *   - start / the instructions page use isStartable (published + complete); a start never builds
 * Callers: the admin publish toggle, the daily mock day / program save and toggle, the instructions page and the start.
 * Mock creation (admin form, bulk import) only ever writes DRAFTS.
 * SECTION-CHOICE-GROUP (migration 161): the plan, the readiness and the build state are group-aware (lib/mocks/mock-plan.ts,
 * lib/mocks/choice.ts); choiceSections / checkChoice give the start its "choose one" sections from the BUILT mock.
 * MOCK-MEDIUM (migration 163): an unbuilt mock's readiness counts with fn_mock_eligible_counts — the mock's OWN pool (its
 * medium; a LANGUAGE section any language; never a question already in another mock of the exam + medium, Q7), the same
 * counter fn_mock_build checks with. sectionCounts (the exam-wide admin cards) is unchanged.
 */

export type MockReadiness = {
  mockTestId: string;
  status: string | null;
  isDynamic: boolean;
  built: boolean;
  complete: boolean;
  buildable: boolean;
  sections: SectionReadiness[];
  plan: MockPlanItem[];
  message: string | null;
};

export type MockActor = { id: string | null; email: string | null };

type BuildState = { built: boolean; complete: boolean; questions: number; sections: Array<{ id?: string; name: string; required: number; built: number; group?: string | null }> };

type Sb = any;

export class MockReadinessService {
  static async buildState(mockTestId: string, sb: Sb = createAdminServerSupabaseClient()): Promise<BuildState> {
    const { data, error } = await sb.rpc("fn_mock_build_state", { p_mock_test_id: mockTestId });
    if (error) throw new Error("MOCK_BUILD_STATE_READ_FAILED");
    return data as BuildState;
  }

  /** per section subject: questions in the bank (every status) and eligible ones — migration 160's one rule */
  static async sectionCounts(examId: string, subjectIds: string[], sb: Sb = createAdminServerSupabaseClient()): Promise<Map<string, { inBank: number; eligible: number }>> {
    const out = new Map<string, { inBank: number; eligible: number }>();
    const ids = [...new Set(subjectIds.filter(Boolean))];
    if (!examId || ids.length === 0) return out;
    const { data, error } = await sb.rpc("fn_mock_section_counts", { p_exam_id: examId, p_subject_ids: ids });
    if (error) throw new Error("MOCK_SECTION_COUNTS_READ_FAILED");
    for (const r of (data as Array<{ subject_id: string; in_bank: number; eligible: number }>) || []) out.set(r.subject_id, { inBank: Number(r.in_bank) || 0, eligible: Number(r.eligible) || 0 });
    return out;
  }

  /** MOCK-MEDIUM (163): per section subject, the mock's own eligible pool — in its medium (inMedium) and also unused (eligible) */
  static async mockCounts(mockTestId: string, subjectIds: string[], sb: Sb = createAdminServerSupabaseClient()): Promise<Map<string, { inMedium: number; eligible: number }>> {
    const out = new Map<string, { inMedium: number; eligible: number }>();
    const ids = [...new Set(subjectIds.filter(Boolean))];
    if (!mockTestId || ids.length === 0) return out;
    const { data, error } = await sb.rpc("fn_mock_eligible_counts", { p_mock_test_id: mockTestId, p_subject_ids: ids });
    if (error) throw new Error("MOCK_ELIGIBLE_COUNTS_READ_FAILED");
    for (const r of (data as Array<{ subject_id: string; in_medium: number; eligible: number }>) || []) out.set(r.subject_id, { inMedium: Number(r.in_medium) || 0, eligible: Number(r.eligible) || 0 });
    return out;
  }

  /** the mock's plan (template + its own pattern's sections) and its exam (the pattern's cycle exam) */
  static async planFor(mockTestId: string, sb: Sb = createAdminServerSupabaseClient()): Promise<{ mock: any; plan: MockPlanItem[]; examId: string | null }> {
    const { data: mock, error } = await sb
      .from("mock_tests")
      .select("id, slug, status, is_dynamic, medium, template_id, mock_templates(id, pattern_id, test_type, description)")
      .eq("id", mockTestId)
      .maybeSingle();
    if (error) throw new Error("MOCK_READ_FAILED");
    if (!mock) return { mock: null, plan: [], examId: null };
    const tpl = (mock as any).mock_templates;
    const patternId: string | null = tpl?.pattern_id ?? null;
    if (!patternId) return { mock, plan: [], examId: null };
    const [secRes, patRes] = await Promise.all([
      sb.from("pattern_sections")
        .select("id, pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order, choice_group")
        .eq("pattern_id", patternId)
        .order("section_order", { ascending: true }),
      sb.from("exam_patterns").select("id, exam_cycles(exam_id)").eq("id", patternId).maybeSingle(),
    ]);
    if (secRes.error) throw new Error("MOCK_SECTIONS_READ_FAILED");
    if (patRes.error) throw new Error("MOCK_PATTERN_READ_FAILED");
    const cycle = patRes.data?.exam_cycles;
    const examId: string | null = (Array.isArray(cycle) ? cycle[0]?.exam_id : cycle?.exam_id) ?? null;
    return { mock, plan: planMockSections(tpl, (mock as any).slug, (secRes.data as PatternSectionRow[]) || []), examId };
  }

  static async getReadiness(mockTestId: string, sb: Sb = createAdminServerSupabaseClient()): Promise<MockReadiness> {
    const state = await MockReadinessService.buildState(mockTestId, sb);
    const { mock, plan, examId } = await MockReadinessService.planFor(mockTestId, sb);
    const base = { mockTestId, status: mock?.status ?? null, isDynamic: !!mock?.is_dynamic, plan };
    if (state.built) {
      const sections = state.sections.map((s) => ({ name: s.name, required: s.required, eligible: s.built, inBank: s.built, short: Math.max(0, s.required - s.built), group: s.group ?? null }));
      return { ...base, built: true, complete: state.complete, buildable: state.complete, sections, message: state.complete ? null : "This mock was built incomplete; it cannot be published." };
    }
    if (!mock) return { ...base, built: false, complete: false, buildable: false, sections: [], message: "Mock test not found." };
    if (!examId || plan.length === 0) return { ...base, built: false, complete: false, buildable: false, sections: [], message: "This mock's pattern has no sections (or no exam)." };
    // MOCK-MEDIUM (163): the mock's own pool (medium + no reuse), the counter the builder checks with
    const [bank, counts] = await Promise.all([
      MockReadinessService.sectionCounts(examId, plan.map((p) => p.subjectId), sb),
      MockReadinessService.mockCounts(mockTestId, plan.map((p) => p.subjectId), sb),
    ]);
    const medium = parseMedium((mock as any).medium);
    const sections = plan.map((p) => {
      const c = counts.get(p.subjectId) ?? { inMedium: 0, eligible: 0 };
      return { name: p.sectionName, required: p.required, eligible: c.eligible, inMedium: c.inMedium, inBank: bank.get(p.subjectId)?.inBank ?? 0, short: Math.max(0, p.required - c.eligible), group: p.choiceGroup };
    });
    const unequal = unequalGroups(plan);
    const message = unequal.length > 0 ? `The alternatives of ${unequal.join(", ")} differ in questions, marks or negative mark; make them equal in Mock Tests › Sections.` : shortMessage(sections, medium);
    return { ...base, built: false, complete: false, buildable: message === null, sections, message };
  }

  /** the ONLY publish: build (all-or-nothing) + published + audit, in one database transaction */
  static async publish(mockTestId: string, actor: MockActor, sb: Sb = createAdminServerSupabaseClient()): Promise<{ ok: true; state: string } | { ok: false; message: string }> {
    const { plan } = await MockReadinessService.planFor(mockTestId, sb);
    const { data, error } = await sb.rpc("fn_mock_publish", {
      p_mock_test_id: mockTestId,
      p_plan: planPayload(plan),
      p_actor_id: actor.id,
      p_actor_email: actor.email ?? "",
    });
    if (error) {
      return { ok: false, message: shortFromDbError(error.message) ?? mediumErrorMessage(error.message) ?? (/MOCK_GROUP_UNEQUAL/.test(error.message || "") ? "The alternatives of a choice group differ in questions, marks or negative mark; make them equal in Mock Tests › Sections." : /MOCK_BUILD_PARTIAL/.test(error.message || "") ? "This mock was built incomplete; it cannot be published." : /no section|no exam/.test(error.message || "") ? "This mock's pattern has no sections (or no exam)." : "The mock could not be published.") };
    }
    return { ok: true, state: (data?.state as string | undefined) ?? "BUILT" };
  }

  static async unpublish(mockTestId: string, sb: Sb = createAdminServerSupabaseClient()): Promise<{ ok: boolean }> {
    const { error } = await sb.from("mock_tests").update({ status: "draft", updated_at: new Date().toISOString() }).eq("id", mockTestId);
    return { ok: !error };
  }

  /** a student may start: published and (a static mock) fully built — a start never builds */
  static async isStartable(mockTestId: string, sb: Sb = createAdminServerSupabaseClient()): Promise<{ ok: boolean; message: string | null }> {
    const { data: mock, error } = await sb.from("mock_tests").select("id, status, is_dynamic").eq("id", mockTestId).maybeSingle();
    if (error || !mock) return { ok: false, message: "This mock test is not available." };
    if ((mock as any).is_dynamic) return { ok: true, message: null };
    if ((mock as any).status !== "published") return { ok: false, message: "This mock test is not published yet." };
    const state = await MockReadinessService.buildState(mockTestId, sb);
    if (!state.complete) return { ok: false, message: "This mock test is not ready yet — its questions are still being prepared. Please check back later." };
    return { ok: true, message: null };
  }

  /** SECTION-CHOICE-GROUP: the BUILT mock's sections as the choice rule reads them (id, group, required, built) */
  static async choiceSections(mockTestId: string, sb: Sb = createAdminServerSupabaseClient()): Promise<ChoiceSection[]> {
    const state = await MockReadinessService.buildState(mockTestId, sb);
    return state.sections.map((s) => ({ id: String(s.id ?? ""), name: s.name, choiceGroup: s.group ?? null, required: Number(s.required) || 0, built: Number(s.built) || 0 }));
  }

  /** the start's choice check (the database re-checks it at the insert: trg_test_attempts_choice_check) */
  static async checkChoice(mockTestId: string, picked: Record<string, string> | null | undefined, sb: Sb = createAdminServerSupabaseClient()): Promise<ChoiceResult> {
    return resolveChoice(await MockReadinessService.choiceSections(mockTestId, sb), picked);
  }

  /** totals for a NEW draft (questions, marks) from its plan — never typed values */
  static async plannedTotals(mockTestId: string, sb: Sb = createAdminServerSupabaseClient()): Promise<{ questions: number; marks: number }> {
    const { plan } = await MockReadinessService.planFor(mockTestId, sb);
    return planTotals(plan);
  }
}
