"use server";



import { guardAdminAction, dbFailure, sanitizeActionResult, actionFailure } from "@/lib/auth/require-admin";
import { moderationDecision, FLAG_ID } from "@/lib/community/moderation";
import { reportWriteFailure, errorCode } from "@/lib/ops/write-failure";
import { featureDisabledActionResult } from "@/lib/features/gates";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { IMAGE_PROCESSING_UNAVAILABLE } from "@/lib/images/unavailable";
import { parsePatternForm } from "@/lib/admin/pattern-form";
import { checkCycleOrder, cycleDbMessage, readCycleForm, type CycleValues } from "@/lib/admin/cycle-input";
import { AdminService, getIstTomorrowDateStr } from "@/services/admin.service";
import { MockReadinessService } from "@/services/mock-readiness.service";
import { planMockSections, planTotals, storedNumber, type PatternSectionRow } from "@/lib/mocks/mock-plan";
import { mediumErrorMessage, parseMedium } from "@/lib/mocks/medium";
import { BulkImportEngine, BulkImportPayload, BulkImportResult } from "@/lib/admin/bulk-importer";
import { QuestionCsvImporterService } from "@/services/question-factory/question-csv-importer.service";
import { AdminQuestionFactoryService } from "@/services/question-factory/admin-question-factory.service";
import type { QuestionAuthoringItem, QuestionOptionKey } from "@/types/question-factory";
import { revalidatePath, revalidateTag } from "next/cache";
import { revalidatePublicPages } from "@/lib/cache/revalidate-public";

export interface AdminActionResult {
  success?: boolean;
  error?: string;
  message?: string;
  data?: unknown;
}

// Helper: Ensure conducting organization exists
async function getDefaultOrgId(supabase: AppSupabaseClient): Promise<string | null> {
  const { data: org } = await supabase.from("conducting_orgs").select("id").limit(1).maybeSingle();
  if (org) return org.id;
  const { data: newOrg } = await supabase
    .from("conducting_orgs")
    .insert({
      name: "Courage Library Examination Board",
      slug: "courage-library-exam-board",
      is_active: true,
    })
    .select("id")
    .single();
  return newOrg?.id ?? null;
}

/**
 * Server Action: Execute Bulk Content Ingestion (Preview or Commit)
 */
export async function executeBulkImportAction(payload: BulkImportPayload): Promise<BulkImportResult> {
  const __auth = await guardAdminAction({ permission: payload?.mode !== "commit" ? "questions.add" : "questions.import_bulk" }) /* SEC-1B Q1: commit admin only */;
  if (!__auth.ok) {
    return { ...__auth, entity: String(payload?.entity ?? ""), totalRecords: 0, created: 0, updated: 0, skipped: 0, brokenReferencesCount: 0, errors: [__auth.message], warnings: [] };
  }
  const result = await BulkImportEngine.processImport(payload);
  if (payload.mode === "commit") {
    revalidatePath("/admin");
    revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
    revalidatePath("/admin/exams");
    revalidatePath("/admin/mock-tests/patterns");
    revalidatePath("/admin/mock-tests/sections");
    revalidatePath("/admin/questions");
    revalidatePath("/admin/exams/cycles");
    revalidatePath("/admin/mock-tests");
  }
  return sanitizeActionResult("executeBulkImportAction", await (result));
}

/**
 * Server Action: Upload Question or Option Image to Supabase Storage
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): the bytes decide (PNG / JPEG / WebP / GIF, never SVG), ≤ 1 MB and
 * ≤ 25 megapixels, re-encoded to WebP ≤ 1600 px wide with metadata removed, stored at questions/<sha256>.webp — the
 * form's folder, file name and browser type never reach the path (lib/images/content-upload.ts). Admin or staff only.
 */
export async function uploadBulkImportImageAction(
  formData: FormData
): Promise<{ success: boolean; url?: string; filename?: string; note?: string; error?: string; message?: string }> {
  const authCheck = await guardAdminAction({ permission: "questions.add" });
  if (!authCheck.ok) return authCheck;

  const file = formData.get("file");
  // loaded on use: the image pipeline (server-only) stays out of every other action of this module
  const { storeContentImage } = await import("@/lib/images/content-upload");
  const stored = await storeContentImage(file, createAdminServerSupabaseClient(), "question").catch(() => ({ ok: false as const, message: IMAGE_PROCESSING_UNAVAILABLE }));
  if (!stored.ok) return { success: false, error: stored.message };
  return {
    success: true,
    url: stored.url,
    filename: file instanceof File ? file.name : undefined,
    ...(stored.note ? { note: stored.note } : {}),
  };
}

export interface BulkImportQuestionRecord {
  question_text: string;
  options: string | Record<string, unknown>;
  options_type?: string;
  correct_answer: string;
  difficulty?: string;
  topic?: string;
  explanation?: string;
  category_id?: string;
  pattern_section_id?: string;
  section_name?: string;
  question_image?: string;
  pyq_year?: string | number;
  pyq_source?: string;
  is_active?: boolean | string;
  language?: string;
  /** IMPORTER-POLISH-B: optional columns, checked by the CSV importer */
  exam_date?: string;
  shift?: string;
  right_pct?: string;
  time_sensitive?: string;
  /** PASSAGE-GROUPS P1: a passage set (lib/questions/passage-set.ts) — the key on every row of the set; the text, title and kind
   *  on its first row only */
  passage_key?: string;
  passage_text?: string;
  passage_title?: string;
  passage_kind?: string;
  /** the explanation was written by an AI (the page's switch; on unless it says false): a staff-only mark until approval */
  explanation_ai?: boolean;
}

/**
 * Server Action: Import bulk question rows through the Question Factory (QF-1).
 * Every row passes the same five gates as external-AI input and lands as a DRAFT
 * version; nothing is published and no taxonomy/exam entities are ever created.
 * Unresolved subject/topic/exam references reject the row with an explicit message.
 * IMPORTER-FIXPACK (F8): `csv` = the CSV text of these rows (header + each row's own text); the server counts each row's cells
 * from it and refuses a row cut short. Without it (another caller) nothing is counted.
 */
export async function importBulkQuestionsAction(
  rows: BulkImportQuestionRecord[],
  mode: "dry-run" | "commit" = "commit",
  csv?: { header: string; rows: string[] }
): Promise<{ success: boolean; inserted: number; failed: number; errors: string[]; warnings?: string[] }> {
  const authCheck = await guardAdminAction({ permission: mode !== "commit" ? "questions.add" : "questions.import_bulk" }) /* SEC-1B Q1: commit admin only */;
  if (!authCheck.ok) return { ...authCheck, inserted: 0, failed: 0, errors: [authCheck.message] };

  const summary = await QuestionCsvImporterService.run({
    rows: rows.map((r) => ({ ...r })),
    mode: mode === "dry-run" ? "dry-run" : "commit",
    actorId: authCheck.userId,
    supabase: createAdminServerSupabaseClient(),
    rowMetadata: rows.map((r) => (r.explanation_ai === false ? null : { explanationAi: true })),
    ...(csv !== undefined ? { csv } : {}),
  });

  const errors = summary.rows
    .filter((r) => r.status === "REJECTED")
    .map((r) => `Row ${r.row}: ${r.errors.join(" ") || "Rejected."}`);
  const warnings = summary.rows
    .filter((r) => r.warnings.length > 0)
    .map((r) => `Row ${r.row}: ${r.warnings.join(" ")}`);

  if (mode === "commit") {
    revalidatePath("/admin/questions");
    revalidatePath("/admin/questions/drafts");
  }

  return {
    success: summary.rejected === 0,
    inserted: mode === "commit" ? summary.imported : summary.accepted,
    failed: summary.rejected,
    errors,
    warnings,
  };
}

/* ========================================================================= */
/* 1. CATEGORY CRUD ACTIONS                                                  */
/* ========================================================================= */




/* ========================================================================= */
/* 2. PATTERN CRUD ACTIONS                                                   */
/* ========================================================================= */

/**
 * ADMIN-DRAFT-EXAMS (owner, 2026-12-05): the exam chosen in an admin setup form must exist. Active and draft exams are
 * both allowed (a pattern / cycle is set up before go-live); there is no separate archived state (Archive = draft).
 * Returns the form error, or null when the exam exists.
 */
async function adminFormExam(
  supabase: ReturnType<typeof createAdminServerSupabaseClient>,
  examId: string,
  where: string,
): Promise<AdminActionResult | null> {
  const { data, error } = await supabase.from("exams").select("id").eq("id", examId).maybeSingle();
  if (error) return dbFailure(where, error);
  if (!data) return { error: "That exam does not exist. Choose the exam again." };
  return null;
}

export async function createPatternAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const categoryId = String(formData.get("categoryId") || "").trim();
  if (!categoryId) return { error: "Choose the exam." };
  // PATTERN-INTAKE-1 P0: every field required and checked — no silent 100 / 200 / 60 / 0.5; Active only when ticked
  const form = parsePatternForm((k) => formData.get(k));
  if (!form.ok) return { error: form.error };
  const { name, tierName, durationMinutes, totalQuestions, totalMarks, negativeMarkValue, isActive } = form.values;

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  // ADMIN-DRAFT-EXAMS: the exam must exist; active OR draft (a pattern is set up before the exam goes live)
  const examCheck = await adminFormExam(supabase, categoryId, "createPatternAction");
  if (examCheck) return examCheck;

  // EXAM-INTAKE-1 E2 (owner 2026-12-04): the admin CHOOSES the cycle of a new pattern (a pattern is per cycle + tier). The
  // chosen cycle must belong to the exam; without a choice, an exam with several cycles is refused (never "the first one").
  const cycleId = String(formData.get("cycleId") || "").trim();
  let cycle: { id: string } | null = null;
  if (cycleId) {
    const { data: chosen, error: chosenErr } = await supabase.from("exam_cycles").select("id, exam_id").eq("id", cycleId).maybeSingle();
    if (chosenErr) return dbFailure("createPatternAction", chosenErr);
    if (!chosen || chosen.exam_id !== categoryId) return { error: "The cycle does not belong to this exam. Choose the cycle again." };
    cycle = { id: chosen.id };
  } else {
    const { data: all, error: allErr } = await supabase.from("exam_cycles").select("id").eq("exam_id", categoryId);
    if (allErr) return dbFailure("createPatternAction", allErr);
    if ((all || []).length > 1) return { error: "This exam has more than one cycle. Choose the cycle for the pattern." };
    cycle = (all || [])[0] ?? null;
  }
  // an exam without any cycle: unchanged legacy behaviour (MOCK-SAFETY-1, a separate backlog item)
  if (!cycle) {
    const { data: newCycle, error: cycErr } = await supabase
      .from("exam_cycles")
      .insert({
        exam_id: categoryId,
        cycle_year: 2026,
        status: "active",
      })
      .select("id")
      .single();
    if (cycErr) return dbFailure("createPatternAction", cycErr);
    cycle = newCycle;
  }

  const { error } = await supabase.from("exam_patterns").insert({
    exam_cycle_id: cycle.id,
    name,
    tier_name: tierName,
    duration_minutes: durationMinutes,
    total_questions: totalQuestions,
    total_marks: totalMarks,
    negative_mark_value: negativeMarkValue,
    is_active: isActive, // PATTERN-INTAKE-1 P0: the Active box (unticked by default) — inactive stays inactive
  });

  if (error?.code === "23505") return { error: `This cycle already has a pattern for "${tierName}". Edit that pattern instead.` };
  if (error) return dbFailure("createPatternAction", error);

  revalidatePath("/admin/mock-tests/patterns");
  revalidatePath("/admin/mock-tests/sections");
  revalidatePath("/admin/questions");
  revalidatePath("/admin/mock-tests");
  return { success: true, message: `Pattern "${name}" created${isActive ? "" : " (inactive — activate it when it is ready)"}.` };
}

export async function updatePatternAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const id = String(formData.get("id") || "").trim();
  if (!id) return { error: "Pattern ID is required." };
  // PATTERN-INTAKE-1 P0: the same checks as a new pattern — a blank field is refused, never replaced by a default.
  // The edit form has no Active box: is_active is changed only by the Activate / Deactivate toggle.
  const form = parsePatternForm((k) => formData.get(k));
  if (!form.ok) return { error: form.error };
  const { name, tierName, durationMinutes, totalQuestions, totalMarks, negativeMarkValue } = form.values;

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  const { error } = await supabase.from("exam_patterns").update({
    name,
    tier_name: tierName,
    duration_minutes: durationMinutes,
    total_questions: totalQuestions,
    total_marks: totalMarks,
    negative_mark_value: negativeMarkValue,
    updated_at: new Date().toISOString(),
  }).eq("id", id);

  if (error) return dbFailure("updatePatternAction", error);

  revalidatePath("/admin/mock-tests/patterns");
  return { success: true, message: `Pattern "${name}" updated successfully.` };
}

export async function togglePatternStatusAction(patternId: string, currentActive: boolean): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  const { error } = await supabase.from("exam_patterns").update({ is_active: !currentActive }).eq("id", patternId);
  if (error) return dbFailure("togglePatternStatusAction", error);

  revalidatePath("/admin/mock-tests/patterns");
  revalidatePath("/admin/mock-tests/sections");
  // OFFICIAL-SECTION-NAMES-1: students see the section names of ACTIVE patterns (exam pages + the course, "learn" tag)
  revalidatePath("/exams/[slug]", "page");
  revalidateTag("learn");
  return { success: true, message: `Pattern ${!currentActive ? "activated" : "deactivated"} successfully.` };
}

/**
 * Server Action: Delete a Pattern safely with dependency verification
 */
export async function deletePatternAction(patternId: string): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.delete" });
  if (!authCheck.ok) return authCheck;

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  // Check dependent mock templates & mock tests
  const { data: templates } = await supabase
    .from("mock_templates")
    .select("id, mock_tests(id)")
    .eq("pattern_id", patternId);

  const mockTestCount = (templates || []).reduce(
    (acc: number, t: { mock_tests?: unknown[] }) => acc + (t.mock_tests?.length || 0),
    0
  );

  if (mockTestCount > 0) {
    return {
      error: `Cannot delete pattern: ${mockTestCount} active mock test paper(s) depend on this blueprint. Deactivate the pattern instead to protect candidate attempt history.`,
    };
  }

  // Delete empty template shells if any
  await supabase.from("mock_templates").delete().eq("pattern_id", patternId);

  const { error: delErr } = await supabase.from("exam_patterns").delete().eq("id", patternId);
  if (delErr) {
    return dbFailure("deletePatternAction", delErr);
  }

  revalidatePath("/admin/mock-tests/patterns");
  revalidatePath("/admin/mock-tests");
  return { success: true, message: "Pattern deleted successfully." };
}

/* ========================================================================= */
/* 3. SECTION CRUD ACTIONS                                                   */
/* ========================================================================= */

export async function createSectionAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const patternId = (formData.get("patternId") as string || "").trim();
  const subjectId = (formData.get("subjectId") as string || "").trim();
  const name = (formData.get("name") as string || "").trim();
  const questionCount = Number(formData.get("questionCount") || 25);
  const marksPerQuestion = Number(formData.get("marksPerQuestion") || 2.0);
  const negativeMark = storedNumber(formData.get("negativeMark") as string | null, 0.5); // a typed 0 stays 0

  if (!patternId) return { error: "Please select a pattern." };
  if (!subjectId) return { error: "Please select a subject. New subjects are created in Admin → Taxonomy (/admin/taxonomy)." };
  if (!name) return { error: "Section name is required." };
  if (!questionCount || questionCount < 1) return { error: "Question count must be at least 1." };
  if (!marksPerQuestion || marksPerQuestion <= 0) return { error: "Marks per question must be > 0." };
  const choiceGroup = sectionChoiceGroup(formData);
  if (choiceGroup === false) return { error: CHOICE_GROUP_HINT };

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  // Duplicate Check: (pattern_id + section_name)
  const { data: existing } = await supabase
    .from("pattern_sections")
    .select("id")
    .eq("pattern_id", patternId)
    .ilike("section_name", name)
    .limit(1);

  if (existing && existing.length > 0) {
    return { error: `"${name}" already exists in this pattern.` };
  }

  // GAP2-1b: sections must use an EXISTING subject node; taxonomy is never created here.
  const { data: subject } = await supabase
    .from("canonical_taxonomy_nodes")
    .select("id, is_active")
    .eq("id", subjectId)
    .eq("node_type", "SUBJECT")
    .maybeSingle();

  if (!subject || !subject.is_active) {
    return { error: "Select an existing active subject. New subjects are created in Admin → Taxonomy (/admin/taxonomy)." };
  }

  // Get current max section_order for this pattern
  const { data: orderData } = await supabase
    .from("pattern_sections")
    .select("section_order")
    .eq("pattern_id", patternId)
    .order("section_order", { ascending: false })
    .limit(1);

  const nextOrder = (orderData?.[0]?.section_order || 0) + 1;

  const { data: inserted, error: insErr } = await supabase.from("pattern_sections").insert({
    pattern_id: patternId,
    subject_id: subject.id,
    section_name: name,
    num_questions: questionCount,
    marks_per_question: marksPerQuestion,
    negative_mark: negativeMark,
    section_order: nextOrder,
  }).select("id").single();

  if (insErr || !inserted) return dbFailure("createSectionAction", insErr);
  // SECTION-CHOICE-GROUP: the group is set through the audited setter (refused on a pattern with a published mock)
  if (choiceGroup) {
    const set = await setSectionChoiceGroup(inserted.id, choiceGroup, authCheck);
    if (set) return { error: `"${name}" was added without its choice group: ${set}` };
  }

  revalidatePath("/admin/mock-tests/sections");
  revalidatePath("/admin/mock-tests/patterns");
  revalidatePath("/admin/mock-tests");
  return { success: true, message: `"${name}" added successfully.` };
}

export async function updateSectionAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const id = formData.get("id") as string;
  const name = (formData.get("name") as string || "").trim();
  const questionCount = Number(formData.get("questionCount") || 25);
  const marksPerQuestion = Number(formData.get("marksPerQuestion") || 2.0);
  const negativeMark = storedNumber(formData.get("negativeMark") as string | null, 0.5); // a typed 0 stays 0

  if (!id || !name) return { error: "Section ID and Name are required." };
  if (name.length > 120) return { error: "Section name: at most 120 characters." };
  const choiceGroup = sectionChoiceGroup(formData);
  if (choiceGroup === false) return { error: CHOICE_GROUP_HINT };

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  // OFFICIAL-SECTION-NAMES-1: the name is the exam's OFFICIAL section name (what students see); the master subject
  // link (subject_id) is never changed here, so lessons and questions stay shared. One name per pattern.
  const { data: current } = await supabase.from("pattern_sections").select("pattern_id, choice_group").eq("id", id).maybeSingle();
  if (!current) return { error: "Section not found. Reload the page." };
  const { data: clash } = await supabase.from("pattern_sections").select("id").eq("pattern_id", current.pattern_id).ilike("section_name", name).neq("id", id).limit(1);
  if (clash && clash.length > 0) return { error: `"${name}" already exists in this pattern.` };
  // SECTION-CHOICE-GROUP: a changed group first, through the audited setter — refused (nothing saved) on a pattern
  // that has a published mock (CHOICE_GROUP_LOCKED, enforced by the database)
  if ((current.choice_group ?? null) !== choiceGroup) {
    const set = await setSectionChoiceGroup(id, choiceGroup, authCheck);
    if (set) return { error: set };
  }

  const { error } = await supabase.from("pattern_sections").update({
    section_name: name,
    num_questions: questionCount,
    marks_per_question: marksPerQuestion,
    negative_mark: negativeMark,
    updated_at: new Date().toISOString(),
  }).eq("id", id);

  if (error) return dbFailure("updateSectionAction", error);

  revalidatePath("/admin/mock-tests/sections");
  revalidatePath("/admin/mock-tests/patterns");
  // the exam course shows the section name (cached 15 min otherwise); "learn" = LEARN_CACHE_TAG (master-lesson.service,
  // not imported here: this file is loaded by offline gates that cannot load server-only modules)
  revalidateTag("learn");
  revalidatePath("/exams/[slug]", "page");
  return { success: true, message: `Section "${name}" updated successfully.` };
}

/** SECTION-CHOICE-GROUP: the form's "Choice group" — null when empty, false when not a valid key */
const CHOICE_GROUP_HINT = "Choice group: lower-case letters, digits or _ (starting with a letter, at most 40), e.g. language — or leave it empty.";
function sectionChoiceGroup(formData: FormData): string | null | false {
  const raw = String(formData.get("choiceGroup") ?? "").trim().toLowerCase();
  if (!raw) return null;
  return /^[a-z][a-z0-9_]{0,39}$/.test(raw) ? raw : false;
}

/** the audited setter (migration 161): null on success, else the message to show */
async function setSectionChoiceGroup(sectionId: string, choiceGroup: string | null, actor: { userId?: string | null; userEmail?: string | null }): Promise<string | null> {
  const { error } = await createAdminServerSupabaseClient().rpc("fn_pattern_section_set_choice_group", {
    p_section_id: sectionId,
    p_choice_group: choiceGroup ?? "",
    p_actor_id: actor.userId ?? null,
    p_actor_email: actor.userEmail ?? "",
  } as never);
  if (!error) return null;
  if (/CHOICE_GROUP_LOCKED/.test(error.message || "")) return "This pattern has a published mock: its choice groups cannot change. Unpublish its mocks first.";
  if (/CHOICE_GROUP: a group key/.test(error.message || "")) return CHOICE_GROUP_HINT;
  dbFailure("setSectionChoiceGroup", error);
  return "The choice group could not be saved. Please try again.";
}

/**
 * Server Action: Safely Delete Section without deleting questions
 */
export async function deleteSectionAction(sectionId: string): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.delete" });
  if (!authCheck.ok) return authCheck;

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  const { error } = await supabase.from("pattern_sections").delete().eq("id", sectionId);
  // SECTION-CHOICE-GROUP (161): a grouped section of a pattern with a published mock is not deleted
  if (error && /CHOICE_GROUP_LOCKED/.test(error.message || "")) return actionFailure("VALIDATION", "This pattern has a published mock: a section of a choice group cannot be deleted. Unpublish its mocks first.");
  if (error) return dbFailure("deleteSectionAction", error);

  revalidatePath("/admin/mock-tests/sections");
  revalidatePath("/admin/mock-tests/patterns");
  revalidatePath("/admin/mock-tests");
  return { success: true, message: "Section deleted successfully (all questions in bank preserved)." };
}

/* ========================================================================= */
/* 4. SCHEDULE CRUD ACTIONS                                                  */
/* ========================================================================= */

/**
 * ADMIN-DATA-1: recruitment cycles — admin + staff (owner answer 2), validated on the server (lib/admin/cycle-input.ts),
 * written with their audit row in ONE transaction (fn_exam_cycle_save: EXAM_CYCLE_CREATE / EXAM_CYCLE_UPDATE, who and
 * the changed columns). An update writes ONLY the fields the form sent (partial-form safety, every cycle field).
 */
const CYCLE_COLUMNS =
  "cycle_year, status, notification_date, application_start_date, application_end_date, exam_window_start, exam_window_end, admit_card_date, result_date, official_notice_url, total_vacancies";

async function saveCycle(
  where: string,
  auth: { userId: string; userEmail?: string | null },
  id: string | null,
  examId: string | null,
  values: CycleValues,
): Promise<AdminActionResult | null> {
  const supabase = createAdminServerSupabaseClient();
  const { error } = await supabase.rpc("fn_exam_cycle_save", {
    p_id: id as string,
    p_exam_id: examId as string,
    p_values: values,
    p_actor_id: auth.userId,
    p_actor_email: auth.userEmail || "unknown-admin",
  });
  if (error) {
    const plain = cycleDbMessage(error.message);
    return plain ? { error: plain } : dbFailure(where, error);
  }
  return null;
}

export async function createScheduleAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "exams.edit" });
  if (!authCheck.ok) return authCheck;

  const categoryId = formData.get("categoryId") as string;
  if (!categoryId) return { error: "Category is required for schedule creation." };

  const { values, errors } = readCycleForm((n) => formData.get(n), (n) => formData.has(n));
  if (!("cycle_year" in values) && !errors.length) errors.push("Enter the cycle year.");
  errors.push(...checkCycleOrder({}, values));
  if (errors.length) return { error: errors.join(" ") };

  const supabase = createAdminServerSupabaseClient();
  // ADMIN-DRAFT-EXAMS: the exam must exist; active OR draft
  const examCheck = await adminFormExam(supabase, categoryId, "createScheduleAction");
  if (examCheck) return examCheck;

  const failed = await saveCycle("createScheduleAction", authCheck, null, categoryId, { status: "active", ...values });
  if (failed) return failed;

  revalidatePath("/admin/exams/cycles");
  revalidatePublicPages(); // the student exam page shows the cycle ("Next:" line, posts)
  return { success: true, message: `Recruitment Schedule for ${values.cycle_year} created successfully.` };
}

export async function updateScheduleAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "exams.edit" });
  if (!authCheck.ok) return authCheck;

  const id = String(formData.get("id") || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { error: "Schedule ID is required." };

  const { values, errors } = readCycleForm((n) => formData.get(n), (n) => formData.has(n));
  if (errors.length) return { error: errors.join(" ") };

  const supabase = createAdminServerSupabaseClient();
  const { data: before, error: readErr } = await supabase.from("exam_cycles").select(CYCLE_COLUMNS).eq("id", id).maybeSingle();
  if (readErr) return dbFailure("updateScheduleAction", readErr);
  if (!before) return { error: "This cycle no longer exists. Reload the page." };
  const order = checkCycleOrder(before as CycleValues, values);
  if (order.length) return { error: order.join(" ") };

  const failed = await saveCycle("updateScheduleAction", authCheck, id, null, values);
  if (failed) return failed;

  revalidatePath("/admin/exams/cycles");
  revalidatePublicPages();
  return { success: true, message: "Schedule updated successfully." };
}

export async function toggleScheduleStatusAction(scheduleId: string, currentStatus: string): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "exams.edit" });
  if (!authCheck.ok) return authCheck;

  const newStatus = currentStatus === "active" ? "archived" : "active";
  // ADMIN-DATA-1: the same audited save (status only)
  const failed = await saveCycle("toggleScheduleStatusAction", authCheck, String(scheduleId || ""), null, { status: newStatus });
  if (failed) return failed;

  revalidatePath("/admin/exams/cycles");
  return { success: true, message: `Schedule marked as ${newStatus}.` };
}

/**
 * Server Action: Save a single day's configuration in the Daily Mock Program
 */
export async function saveDailyMockDayAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const categoryId = formData.get("categoryId") as string;
  const dayOfWeek = (formData.get("dayOfWeek") as "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday") || "monday";
  const dayLabel = (formData.get("dayLabel") as string) || "Monday";
  const testType = (formData.get("testType") as "daily_sectional" | "mixed" | "full_mock") || "daily_sectional";
  const patternId = formData.get("patternId") as string;
  const activeSectionId = (formData.get("activeSectionId") as string) || null;
  const activeSectionName = (formData.get("activeSectionName") as string) || null;
  const questionCount = Number(formData.get("questionCount") || 25);
  const durationMinutes = Number(formData.get("durationMinutes") || 15);
  const totalMarks = Number(formData.get("totalMarks") || 50);
  const negativeMark = storedNumber(formData.get("negativeMark") as string | null, 0.5); // a typed 0 stays 0
  const language = (formData.get("language") as "both" | "english" | "hindi") || "both";
  const isActive = formData.get("isActive") !== "false";
  const launchDate = (formData.get("launchDate") as string) || getIstTomorrowDateStr();
  const launchTime = (formData.get("launchTime") as string) || "09:00";
  const defaultLanguage = (formData.get("defaultLanguage") as string) || "both";

  if (!categoryId || !patternId) {
    return { error: "Category and Pattern are required." };
  }

  const result = await AdminService.saveAdminDailyMockDay(
    categoryId,
    {
      dayOfWeek,
      dayLabel,
      testType,
      patternId,
      patternName: "",
      activeSectionId,
      activeSectionName,
      questionCount,
      durationMinutes,
      totalMarks,
      negativeMark,
      language,
      isActive,
    },
    launchDate,
    launchTime,
    defaultLanguage,
    { id: authCheck.userId ?? null, email: authCheck.userEmail ?? null } // MOCK-SAFETY-1: the publish audit actor
  );

  if (!result.success) {
    return sanitizeActionResult("saveDailyMockDayAction", await ({ error: result.error || "Failed to update daily mock day." }));
  }

  revalidatePath("/admin/exams/cycles");
  revalidatePath("/mock-tests");
  return { success: true, message: result.warning ? `${dayLabel} schedule saved. ${result.warning}` : `${dayLabel} schedule updated successfully.` };
}

/**
 * Server Action: Launch full 7-day Daily Mock Program
 */
export async function saveDailyMockProgramAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const categoryId = formData.get("categoryId") as string;
  const launchDate = (formData.get("launchDate") as string) || getIstTomorrowDateStr();
  const launchTime = (formData.get("launchTime") as string) || "09:00";
  const defaultLanguage = ((formData.get("defaultLanguage") as string) || "both") as "both" | "english" | "hindi";
  const daysJson = formData.get("daysJson") as string;

  if (!categoryId) return { error: "Category is required." };
  if (!daysJson) return { error: "Days configuration data is missing." };

  try {
    const days = JSON.parse(daysJson);
    const result = await AdminService.saveAdminDailyMockProgram(
      categoryId,
      launchDate,
      launchTime,
      defaultLanguage,
      days,
      { id: authCheck.userId ?? null, email: authCheck.userEmail ?? null } // MOCK-SAFETY-1: the publish audit actor
    );

    if (!result.success) {
      return { error: result.errors.join(". ") };
    }

    revalidatePath("/admin/exams/cycles");
    revalidatePath("/mock-tests");
    const shortDays = result.warnings?.length ? ` ${result.warnings.join(" ")}` : ""; // MOCK-SAFETY-1: short days stay drafts
    return { success: true, message: `7-Day Daily Mock Program launched successfully (${result.updatedCount} days configured).${shortDays}` };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { error: `Invalid configuration data: ${errorMsg}` };
  }
}

export const launchDailyMockProgramAction = saveDailyMockProgramAction;

/**
 * Server Action: Update full 7-day Daily Mock Program (Live Program Safe Update)
 */
export async function updateDailyMockProgramAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const categoryId = formData.get("categoryId") as string;
  const launchDate = (formData.get("launchDate") as string) || getIstTomorrowDateStr();
  const launchTime = (formData.get("launchTime") as string) || "09:00";
  const defaultLanguage = ((formData.get("defaultLanguage") as string) || "both") as "both" | "english" | "hindi";
  const daysJson = formData.get("daysJson") as string;

  if (!categoryId) return { error: "Category is required." };
  if (!daysJson) return { error: "Days configuration data is missing." };

  try {
    const days = JSON.parse(daysJson);
    const result = await AdminService.updateAdminDailyMockProgram(
      categoryId,
      launchDate,
      launchTime,
      defaultLanguage,
      days,
      { id: authCheck.userId ?? null, email: authCheck.userEmail ?? null } // MOCK-SAFETY-1: the publish audit actor
    );

    if (!result.success) {
      return { error: result.errors.join(". ") };
    }

    revalidatePath("/admin/exams/cycles");
    revalidatePath("/mock-tests");
    const shortDays = result.warnings?.length ? ` ${result.warnings.join(" ")}` : ""; // MOCK-SAFETY-1: short days stay drafts
    return { success: true, message: `Weekly Mock Program schedule updated successfully (${result.updatedCount} days configured).${shortDays}` };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { error: `Invalid configuration data: ${errorMsg}` };
  }
}

/**
 * Server Action: Deactivate Entire Daily Mock Program (Destructive Operation with Typed Confirmation)
 */
export async function deactivateDailyMockProgramAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const categoryId = formData.get("categoryId") as string;
  const confirmationText = formData.get("confirmationText") as string;

  if (!categoryId) return { error: "Category is required." };
  if (confirmationText !== "DEACTIVATE") {
    return { error: 'You must type "DEACTIVATE" exactly to confirm deactivation.' };
  }

  const result = await AdminService.deactivateAdminDailyMockProgram(categoryId, confirmationText);
  if (!result.success) {
    return sanitizeActionResult("deactivateDailyMockProgramAction", await ({ error: result.error || "Failed to deactivate weekly program." }));
  }

  revalidatePath("/admin/exams/cycles");
  revalidatePath("/mock-tests");
  return {
    success: true,
    message: `Weekly Daily Mock Program has been deactivated (${result.deactivatedCount} scheduled days stopped). Student attempts and history remain preserved.`,
  };
}

/**
 * Server Action: Toggle single day active status in Daily Mock Program
 */
export async function toggleDailyMockDayAction(templateId: string, currentActive: boolean): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const result = await AdminService.toggleDailyMockDayStatus(templateId, currentActive, { id: authCheck.userId ?? null, email: authCheck.userEmail ?? null });
  if (!result.success) return sanitizeActionResult("toggleDailyMockDayAction", await ({ error: result.error || "Failed to toggle status." }));

  revalidatePath("/admin/exams/cycles");
  revalidatePath("/mock-tests");
  return { success: true, message: result.warning ?? `Day status updated to ${!currentActive ? "Active" : "Inactive"}.` };
}

/* ========================================================================= */
/* 5. QUESTION CRUD ACTIONS (HIERARCHY + PYQ + OPTIONS)                      */
/* ========================================================================= */

/**
 * QF-1: builds a QuestionAuthoringItem from the question manager form.
 * BULK-IMPORT-IMAGES: the figure and the option images are passed on as they are; the gates accept only our uploaded images.
 */
function questionFormToItem(formData: FormData): QuestionAuthoringItem {
  const text = (k: string) => ((formData.get(k) as string) || "").trim();
  const language = text("language").toLowerCase();
  const pyqYear = text("pyqYear");
  const pyqSource = text("pyqSource");
  const item: Record<string, unknown> = {
    clientRef: "manual-1",
    stem: text("statement"),
    language: language === "hindi" || language === "hi" ? "hi" : "en",
    difficulty: (text("difficulty") || "medium").toLowerCase(),
    options: (["A", "B", "C", "D"] as QuestionOptionKey[]).map((key) => ({ key, text: text(`opt${key}Text`), ...(text(`opt${key}Img`) ? { option_image_url: text(`opt${key}Img`) } : {}) })),
    // QB-KEY-1: no default key — an empty key is rejected by the Question Factory validator
    correctKey: text("correctOptionKey").toUpperCase(),
    explanationMd: text("explanation"),
    sourceType: pyqYear || pyqSource ? "PYQ" : "ORIGINAL",
  };
  if (pyqYear || pyqSource) {
    item.pyq = {
      examSlug: pyqSource,
      year: Number(pyqYear),
      reference: `${pyqSource} ${pyqYear}`.trim(),
      // IMPORTER-POLISH-B: only a form that shows these two fields sends them (empty = cleared)
      ...(formData.has("pyqShift") ? { shift: text("pyqShift") || null } : {}),
      ...(formData.has("pyqExamDate") ? { examDate: text("pyqExamDate") || null } : {}),
    };
  }
  if (text("questionImageUrl")) item.question_image_url = text("questionImageUrl");
  return item as unknown as QuestionAuthoringItem;
}

/**
 * QF-1: manual creation goes through the five gates and lands as a DRAFT version.
 * Publication happens only via review + atomic publish in the Question Factory.
 */
export async function createQuestionHierarchyAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const topicId = ((formData.get("topicId") as string) || "").trim();
  if (!((formData.get("statement") as string) || "").trim()) {
    return { error: "Question statement is required." };
  }
  if (!topicId) {
    return { error: "Topic is required." };
  }
  // EXAM-QUESTION-LINK-1 (decision #91): every question belongs to exactly one exam — refused without it
  const examId = ((formData.get("examId") as string) || "").trim();
  if (!examId) {
    return { error: "Choose the exam this question is written for." };
  }

  const res = await AdminQuestionFactoryService.createManualDraft({ topicId, examId }, questionFormToItem(formData));
  if (!res.success) {
    return sanitizeActionResult("createQuestionHierarchyAction", await ({ error: res.error || "Question failed the Question Factory gates." }));
  }

  revalidatePath("/admin/questions");
  revalidatePath("/admin/questions/drafts");
  return {
    success: true,
    message: "Question saved as DRAFT. Submit it for review and publish it from the Question Factory.",
  };
}

/**
 * QF-1: published versions are immutable. Editing either updates the open
 * DRAFT/CHANGES_REQUESTED version or creates a new DRAFT revision for review.
 */
export async function updateQuestionHierarchyAction(
  prevState: AdminActionResult | null,
  formData: FormData
): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "questions.edit" });
  if (!authCheck.ok) return authCheck;

  const questionId = ((formData.get("questionId") as string) || "").trim();
  const topicId = ((formData.get("topicId") as string) || "").trim();
  if (!questionId || !((formData.get("statement") as string) || "").trim()) {
    return { error: "Question ID and statement are required." };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = createAdminServerSupabaseClient();
  const { data: question, error: qErr } = await supabase
    .from("questions")
    .select("id, canonical_topic_id, exam_id, question_versions(id, lifecycle_status)")
    .eq("id", questionId)
    .maybeSingle();
  if (qErr) return dbFailure("updateQuestionHierarchyAction", qErr);
  if (!question) return { error: "Question not found." };

  if (topicId && topicId !== question.canonical_topic_id) {
    return { error: "Changing a question's topic is not supported in QF-1. Create a new question under the correct topic instead." };
  }
  // QUESTION-EDIT-FIX: the exam is the question's own (questions.exam_id); a form that names another one is refused
  const formExamId = ((formData.get("examId") as string) || "").trim();
  if (formExamId && formExamId !== question.exam_id) {
    return { error: "A question cannot move to another exam. Create a new question for that exam instead." };
  }

  const versions = (question.question_versions || []) as Array<{ id: string; lifecycle_status: string }>;
  const editable = versions.find((v) => v.lifecycle_status === "DRAFT" || v.lifecycle_status === "CHANGES_REQUESTED");
  const inReview = versions.find((v) => v.lifecycle_status === "IN_REVIEW" || v.lifecycle_status === "APPROVED");
  if (!editable && inReview) {
    return { error: `This question has a version in ${inReview.lifecycle_status}. Finish its review in the Question Factory first.` };
  }

  const item = questionFormToItem(formData);
  const res = editable
    ? await AdminQuestionFactoryService.editDraft(editable.id, item)
    : await AdminQuestionFactoryService.createRevision(questionId, item);
  if (!res.success) return sanitizeActionResult("updateQuestionHierarchyAction", await ({ error: res.error || "Edit failed the Question Factory gates." }));

  revalidatePath("/admin/questions");
  revalidatePath("/admin/questions/drafts");
  return {
    success: true,
    message: editable
      ? "Draft updated. Submit it for review in the Question Factory."
      : "A new DRAFT revision was created. The published version stays live until the revision is approved and published.",
  };
}

export async function toggleQuestionStatusAction(questionId: string, currentStatus: string): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "questions.edit" });
  if (!authCheck.ok) return authCheck;

  if (currentStatus !== "published" && currentStatus !== "archived") {
    return { error: "Draft questions are published only through review in the Question Factory." };
  }

  const newStatus = currentStatus === "published" ? "archived" : "published";
  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  // Restoring an archived question is allowed by the DB only when its current version is PUBLISHED.
  const { error } = await supabase.from("questions").update({ status: newStatus }).eq("id", questionId);
  if (error) return dbFailure("toggleQuestionStatusAction", error);

  // QB-KEY-1 (decision #53): retire / restore is audited (admin_audit_logs, same shape as the other admin
  // services). If the audit row cannot be written the status change is reverted — no unaudited archive.
  const { error: auditError } = await supabase.from("admin_audit_logs").insert({
    actor_id: authCheck.userId,
    actor_email: authCheck.userEmail,
    action_type: newStatus === "archived" ? "QUESTION_ARCHIVE" : "QUESTION_UNARCHIVE",
    target_entity: "question",
    target_id: questionId,
    old_value: { status: currentStatus },
    new_value: { status: newStatus },
    reason: null,
  });
  if (auditError) {
    await supabase.from("questions").update({ status: currentStatus }).eq("id", questionId);
    return dbFailure("toggleQuestionStatusAction", auditError);
  }

  revalidatePath("/admin/questions");
  revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
  return { success: true, message: `Question status changed to ${newStatus}.` };
}

export async function createQuestionAction(prevState: AdminActionResult | null, formData: FormData): Promise<AdminActionResult> {
  const __auth = await guardAdminAction({ permission: "questions.add" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("createQuestionAction", await (createQuestionHierarchyAction(prevState, formData)));
}

export async function toggleQuestionPublishAction(questionId: string, currentStatus: boolean): Promise<AdminActionResult> {
  const __auth = await guardAdminAction({ permission: "questions.publish" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("toggleQuestionPublishAction", await (toggleQuestionStatusAction(questionId, currentStatus ? "published" : "archived")));
}

export async function deleteQuestionAction(questionId: string): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "questions.delete" });
  if (!authCheck.ok) return authCheck;

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  // Check if question has student responses.
  // TYPES-1 B6 (Class B): test_responses never existed (PGRST205), so this check always passed. Student responses
  // are attempt_answers on mock_questions that use any version of this question.
  const { data: qVersionRows } = await supabase.from("question_versions").select("id").eq("question_id", questionId);
  const qVersionIds = (qVersionRows || []).map((v) => v.id);
  const { data: usedInMocks } = qVersionIds.length
    ? await supabase.from("mock_questions").select("id").in("question_version_id", qVersionIds)
    : { data: [] as { id: string }[] };
  const mockQuestionIds = (usedInMocks || []).map((m) => m.id);
  const { data: responses } = mockQuestionIds.length
    ? await supabase.from("attempt_answers").select("id").in("mock_question_id", mockQuestionIds).limit(1)
    : { data: [] as { id: string }[] };

  // QF-1: versions that were ever submitted, approved or published are immutable history.
  const { data: versions, error: vErr } = await supabase
    .from("question_versions")
    .select("id, lifecycle_status")
    .eq("question_id", questionId);
  const frozen = (versions || []).some((v: { lifecycle_status: string }) =>
    ["IN_REVIEW", "APPROVED", "PUBLISHED", "SUPERSEDED"].includes(v.lifecycle_status)
  );

  if ((responses && responses.length > 0) || frozen || vErr) {
    const { error } = await supabase.from("questions").update({ status: "archived" }).eq("id", questionId);
    if (error) return dbFailure("deleteQuestionAction", error);
    revalidatePath("/admin/questions");
    revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
    return { success: true, message: "Question has published or attempt history; safely archived instead of deleting." };
  }

  // Only never-reviewed drafts reach this point.
  const versionIds = (versions || []).map((v: { id: string }) => v.id);

  if (versionIds.length > 0) {
    await supabase.from("question_version_authoring").delete().in("version_id", versionIds);
    await supabase.from("question_answers").delete().in("question_version_id", versionIds);
    await supabase.from("question_options").delete().in("question_version_id", versionIds);
    await supabase.from("question_versions").delete().eq("question_id", questionId);
  }

  await supabase.from("question_sources").delete().eq("question_id", questionId);
  await supabase.from("questions").delete().eq("id", questionId);

  revalidatePath("/admin/questions");
  return { success: true, message: "Question deleted successfully." };
}

/* ========================================================================= */
/* 6. MOCK TEST CRUD ACTIONS                                                 */
/* ========================================================================= */

export async function createMockTestAction(prevState: AdminActionResult | null, formData: FormData): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const categoryId = formData.get("categoryId") as string;
  const patternId = formData.get("patternId") as string;
  const title = (formData.get("title") as string || "").trim();
  const slug = (formData.get("slug") as string || title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).trim();
  const durationMinutes = Number(formData.get("durationMinutes") || 60);
  // MOCK-MEDIUM (163): optional — en / hi, or none (every language, as before); fn_mock_build draws in it at publish
  const medium = parseMedium(formData.get("medium"));

  if (!title || !slug) return { error: "Title and Slug are required." };
  // MOCK-SAFETY-1: the form's pattern is the mock's pattern — never silently replaced by another template's, and no
  // cycle / pattern is created on the side
  if (!categoryId || !patternId) return { error: "Pick the exam and one of its patterns." };

  const supabase = createAdminServerSupabaseClient();
  const { data: pattern, error: patternErr } = await supabase.from("exam_patterns").select("id, exam_cycle_id, exam_cycles(exam_id)").eq("id", patternId).maybeSingle();
  if (patternErr) return dbFailure("createMockTestAction", patternErr);
  const patternRow = pattern as unknown as { exam_cycle_id: string; exam_cycles: { exam_id: string } | Array<{ exam_id: string }> | null } | null;
  const patternCycle = patternRow?.exam_cycles;
  const patternExamId = (Array.isArray(patternCycle) ? patternCycle[0]?.exam_id : patternCycle?.exam_id) ?? null;
  if (!pattern || patternExamId !== categoryId) return { error: "That pattern does not belong to this exam." };

  const { data: sections, error: secErr } = await supabase
    .from("pattern_sections")
    .select("id, pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order")
    .eq("pattern_id", patternId)
    .order("section_order", { ascending: true });
  if (secErr) return dbFailure("createMockTestAction", secErr);
  const templateShape = { pattern_id: patternId, test_type: "full_length", description: null };
  const plan = planMockSections(templateShape, slug, (sections as PatternSectionRow[]) || []);
  if (plan.length === 0) return { error: "This pattern has no sections yet. Add its sections first." };
  const totals = planTotals(plan); // MOCK-SAFETY-1: totals come from the sections, never typed values

  // the full-length template of THIS exam + pattern (created once)
  let templateId: string | null = null;
  const { data: tData, error: tErr } = await supabase
    .from("mock_templates")
    .select("id")
    .eq("exam_id", categoryId)
    .eq("pattern_id", patternId)
    .eq("test_type", "full_length")
    .limit(1)
    .maybeSingle();
  if (tErr) return dbFailure("createMockTestAction", tErr);
  if (tData) {
    templateId = tData.id;
  } else {
    const { data: newT, error: newTErr } = await supabase.from("mock_templates").insert({
      exam_id: categoryId,
      exam_cycle_id: patternRow!.exam_cycle_id,
      pattern_id: patternId,
      title: `${title} Template`,
      slug: `${slug}-template-${Date.now().toString(36)}`,
      test_type: "full_length",
      is_free: true,
      is_active: true,
    }).select("id").single();
    if (newTErr) return dbFailure("createMockTestAction", newTErr);
    templateId = newT?.id || null;
  }
  if (!templateId) return { error: "Failed to resolve or create the mock template for this pattern." };

  // MOCK-SAFETY-1: a new mock is a DRAFT; it is published only through the checked path (toggleMockTestPublishAction)
  const { error } = await supabase.from("mock_tests").insert({
    template_id: templateId,
    title,
    slug,
    duration_minutes: durationMinutes,
    total_marks: totals.marks,
    total_questions: totals.questions,
    medium,
    status: "draft",
  });

  if (error) return dbFailure("createMockTestAction", error);

  revalidatePath("/admin/mock-tests");
  revalidatePublicPages(); // PERF-HOME-1 (a draft is not public; kept so every mock write revalidates the same way)
  return { success: true, message: `Mock test "${title}" created as a draft (${totals.questions} questions, ${totals.marks} marks). Publish it when every section has enough published questions.` };
}

export async function updateMockTestAction(prevState: AdminActionResult | null, formData: FormData): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.edit" });
  if (!authCheck.ok) return authCheck;

  const id = formData.get("id") as string;
  const title = (formData.get("title") as string || "").trim();
  const slug = (formData.get("slug") as string || "").trim();
  const durationMinutes = Number(formData.get("durationMinutes") || 60);
  // MOCK-MEDIUM (163): sent only by the edit form's medium field; the database refuses a change once built (MEDIUM_LOCKED)
  const mediumSent = formData.has("medium");
  const medium = parseMedium(formData.get("medium"));

  if (!id || !title) return { error: "Mock Test ID and Title are required." };

  const supabase = createAdminServerSupabaseClient();

  // MOCK-SAFETY-1: questions and marks are not editable — they come from the sections (set when the mock is built)
  const { error } = await supabase.from("mock_tests").update({
    title,
    slug: slug || undefined,
    duration_minutes: durationMinutes,
    ...(mediumSent ? { medium } : {}),
    updated_at: new Date().toISOString(),
  }).eq("id", id);

  if (error && mediumErrorMessage(error.message)) return actionFailure("VALIDATION", mediumErrorMessage(error.message)!);
  if (error) return dbFailure("updateMockTestAction", error);

  revalidatePath("/admin/mock-tests");
  revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
  return { success: true, message: `Mock test "${title}" updated successfully.` };
}

export async function toggleMockTestPublishAction(mockTestId: string, currentStatus: boolean): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "mocks.publish" });
  if (!authCheck.ok) return authCheck;

  if (currentStatus) {
    const res = await MockReadinessService.unpublish(mockTestId);
    if (!res.ok) return { error: "The mock test could not be unpublished." };
    revalidatePath("/admin/mock-tests");
    revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
    return { success: true, message: "Mock test marked as draft." };
  }

  // MOCK-SAFETY-1: the ONE publish path — build (all-or-nothing, only when every section has enough eligible
  // questions) + published + audit, in one database transaction
  const res = await MockReadinessService.publish(mockTestId, { id: authCheck.userId ?? null, email: authCheck.userEmail ?? null });
  if (!res.ok) return { error: res.message };

  revalidatePath("/admin/mock-tests");
  revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
  return { success: true, message: res.state === "BUILT" ? "Mock test built and published." : "Mock test published." };
}

/* ========================================================================= */
/* 7. OTHER CMS ACTIONS                                                      */
/* ========================================================================= */

export async function createCourseAction(prevState: AdminActionResult | null, formData: FormData): Promise<AdminActionResult> {
  // GAP2-2b: courses are dormant behind FEATURE_COURSES — gate first (zero calls), canonical guard second.
  const __disabled = featureDisabledActionResult("COURSES");
  if (__disabled) return __disabled;
  const authCheck = await guardAdminAction({ permission: "courses.launch" });
  if (!authCheck.ok) return authCheck;

  const title = formData.get("title") as string;
  const slug = formData.get("slug") as string;
  const priceInr = Number(formData.get("priceInr") || 0);

  if (!title || !slug) return { error: "Title and Slug are required." };

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  const { error } = await supabase.from("courses").insert({
    title,
    slug,
    price_inr: priceInr,
    is_published: true,
    access_tier: "free",
  });

  if (error) return dbFailure("createCourseAction", error);

  revalidatePath("/admin/lessons/legacy");
  return { success: true, message: "Course created successfully." };
}


export async function createInstituteAction(prevState: AdminActionResult | null, formData: FormData): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "institutes.manage" });
  if (!authCheck.ok) return authCheck;

  const name = formData.get("name") as string;
  const slug = formData.get("slug") as string;
  // TYPES-1 B6 (Class B): institutes has no city column — the insert always failed (42703). The form's city value
  // has no column to go to (product follow-up: settings.city or a column; owner Community).

  if (!name || !slug) return { error: "Name and Slug are required." };

  const supabaseRaw = createAdminServerSupabaseClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = supabaseRaw;

  // TYPES-1:B-ADM-INSTITUTES (tracked, owner Community) — institutes requires owner_user_id (which user owns an
  // admin-created institute is a product decision) and has no city column; creating via this form still fails.
  // @ts-expect-error TYPES-1:B-ADM-INSTITUTES — required owner_user_id missing (see above)
  const { error } = await supabase.from("institutes").insert({ name, slug, is_verified: true });

  if (error) return dbFailure("createInstituteAction", error);

  revalidatePath("/admin/institutes");
  return { success: true, message: "Institute created successfully." };
}

// PAY-1 B1 (PAY-LEGACY-RETIRE-1): createSubscriptionPlanAction (legacy subscription_plans rows) is retired — Pro plans
// live in pro_plan_versions (F9) and are not created from the admin UI.

export async function resolveCommunityFlagAction(flagId: string, choice: string = "RESOLVED"): Promise<AdminActionResult> {
  const authCheck = await guardAdminAction({ permission: "moderation.act" });
  if (!authCheck.ok) return authCheck;

  // D-1: the canonical table discussion_moderation_flags (PENDING → RESOLVED_REMOVED | RESOLVED_DISMISSED + resolution_action),
  // the same mapping as fn_moderate_flagged_content (which needs auth.uid() and has no client EXECUTE since 090)
  const decision = moderationDecision(choice);
  if (!decision || !FLAG_ID.test(String(flagId))) return actionFailure("VALIDATION", "Unknown flag or decision.");

  const supabase = createAdminServerSupabaseClient();
  const { data: flag, error } = await supabase
    .from("discussion_moderation_flags")
    .update({ status: decision.status, resolution_action: decision.resolution_action, moderated_by_user_id: authCheck.userId, moderated_at: new Date().toISOString() })
    .eq("id", flagId)
    .eq("status", "PENDING")
    .select("id, target_type, target_id")
    .maybeSingle();
  if (error) return dbFailure("resolveCommunityFlagAction", error);
  if (!flag) return actionFailure("VALIDATION", "This flag was already handled or no longer exists.");

  if (decision.removeContent) {
    const now = new Date().toISOString();
    const { error: removeError } =
      flag.target_type === "MESSAGE"
        ? await supabase.from("discussion_messages").update({ is_deleted: true, deleted_at: now }).eq("id", flag.target_id)
        : await supabase.from("discussion_threads").update({ status: "LOCKED", updated_at: now }).eq("id", flag.target_id);
    if (removeError) return dbFailure("resolveCommunityFlagAction.removeContent", removeError);
  }

  const { error: auditError } = await supabase.from("admin_audit_logs").insert({
    actor_id: authCheck.userId,
    actor_email: authCheck.userEmail,
    action_type: "COMMUNITY_FLAG_MODERATED",
    target_entity: "discussion_moderation_flag",
    target_id: flag.id,
    old_value: { status: "PENDING" },
    new_value: { status: decision.status, resolution_action: decision.resolution_action, target_type: flag.target_type },
    reason: null,
  });
  if (auditError) reportWriteFailure({ fn: "resolveCommunityFlagAction", table: "admin_audit_logs", op: "insert", code: errorCode(auditError), ids: { flagId: flag.id } });

  revalidatePath("/admin/support/flags");
  return { success: true, message: decision.removeContent ? "Content removed and flag resolved." : "Flag dismissed." };
}

// ============================================================================
// ADAPTIVE TESTING ADMIN ACTIONS (PHASE 4D.1)
// ============================================================================

export async function updateAdaptiveGlobalStatusAction(
  updates: Record<string, unknown>,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const result = await AdminAdaptiveService.updateGlobalStatus(updates, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
      reason,
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Adaptive global status updated.", data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update adaptive status.";
    return { error: msg };
  }
}

export async function toggleAdaptiveEmergencyAction(
  disabled: boolean,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const result = await AdminAdaptiveService.toggleEmergencyDisable(disabled, reason, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: disabled ? "Emergency disable enabled." : "Emergency disable cleared.", data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to toggle emergency disable.";
    return { error: msg };
  }
}

export async function updateAdaptiveSafetyLimitsAction(
  limits: any,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const result = await AdminAdaptiveService.updateSafetyLimits(limits, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
      reason,
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Adaptive safety limits updated.", data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update safety limits.";
    return { error: msg };
  }
}

export async function createAdaptiveAlgorithmVersionAction(
  params: any,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const result = await AdminAdaptiveService.createAlgorithmVersion(params, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
      reason,
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Algorithm version created successfully.", data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to create algorithm version.";
    return { error: msg };
  }
}

export async function activateAdaptiveAlgorithmVersionAction(
  versionId: string,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const result = await AdminAdaptiveService.activateAlgorithmVersion(versionId, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
      reason,
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: `Activated algorithm version: ${result.version_code}`, data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to activate algorithm version.";
    return { error: msg };
  }
}

export async function saveAdaptiveConfigAction(
  config: any,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const result = await AdminAdaptiveService.saveAdaptiveConfig(config, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
      reason,
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Adaptive test configuration saved.", data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to save adaptive config.";
    return { error: msg };
  }
}

// ============================================================================
// ADAPTIVE CALIBRATION ADMIN ACTIONS (PHASE 4D.2)
// ============================================================================

export async function recalibrateItemAction(
  questionVersionId: string,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.calibrate" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdaptiveCalibrationService } = await import("@/services/adaptive/adaptive-calibration.service");
    const result = await AdaptiveCalibrationService.recalibrateQuestionVersion(
      questionVersionId,
      { reason },
      { actorId: authCheck.userId || null, actorEmail: authCheck.userEmail || "admin@system.local" }
    );
    revalidatePath("/admin/adaptive");
    return { success: true, message: `Item recalibrated (${result.sample_size} responses).`, data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to recalibrate item.";
    return { error: msg };
  }
}

export async function recalibrateBatchAction(
  questionVersionIds: string[],
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.calibrate" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdaptiveCalibrationService } = await import("@/services/adaptive/adaptive-calibration.service");
    const result = await AdaptiveCalibrationService.recalibrateBatch(
      questionVersionIds,
      { reason },
      { actorId: authCheck.userId || null, actorEmail: authCheck.userEmail || "admin@system.local" }
    );
    revalidatePath("/admin/adaptive");
    return { success: true, message: `Batch recalibrated ${result.processedCount} items.`, data: result };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to recalibrate batch.";
    return { error: msg };
  }
}

export async function flagQuestionVersionAction(
  questionVersionId: string,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.calibrate" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdaptiveCalibrationService } = await import("@/services/adaptive/adaptive-calibration.service");
    await AdaptiveCalibrationService.flagQuestionVersion(questionVersionId, reason, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Item flagged for review." };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to flag item.";
    return { error: msg };
  }
}

export async function unflagQuestionVersionAction(
  questionVersionId: string,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.calibrate" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdaptiveCalibrationService } = await import("@/services/adaptive/adaptive-calibration.service");
    await AdaptiveCalibrationService.unflagQuestionVersion(questionVersionId, reason, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Item unflagged successfully." };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to unflag item.";
    return { error: msg };
  }
}

export async function deprecateQuestionVersionAction(
  questionVersionId: string,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.calibrate" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdaptiveCalibrationService } = await import("@/services/adaptive/adaptive-calibration.service");
    await AdaptiveCalibrationService.deprecateQuestionVersion(questionVersionId, reason, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Item deprecated and excluded from adaptive tests." };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to deprecate item.";
    return { error: msg };
  }
}

export async function restoreQuestionVersionAction(
  questionVersionId: string,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.calibrate" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdaptiveCalibrationService } = await import("@/services/adaptive/adaptive-calibration.service");
    await AdaptiveCalibrationService.restoreQuestionVersion(questionVersionId, reason, {
      actorId: authCheck.userId || null,
      actorEmail: authCheck.userEmail || "admin@system.local",
    });
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Item restored to active pool." };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to restore item.";
    return { error: msg };
  }
}

export async function getItemCalibrationDetailAction(
  questionVersionId: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdaptiveCalibrationService } = await import("@/services/adaptive/adaptive-calibration.service");
    const detail = await AdaptiveCalibrationService.getItemCalibrationDetail(questionVersionId);
    return { success: true, data: detail };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch item detail.";
    return { error: msg };
  }
}

export async function updateEstimatorConfigAction(
  config: Record<string, unknown>,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const updated = await AdminAdaptiveService.updateEstimatorConfig(
      config,
      reason,
      authCheck.userEmail || "admin@system.local"
    );
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Estimator configuration updated successfully.", data: updated };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update estimator configuration.";
    return { error: msg };
  }
}

export async function getAttemptAbilityDetailAction(
  attemptId: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const detail = await AdminAdaptiveService.getAttemptAbilityDetail(attemptId);
    return { success: true, data: detail };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch attempt ability detail.";
    return { error: msg };
  }
}





export async function getCATConfigAction(): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const config = await AdminAdaptiveService.getCATConfig();
    return { success: true, data: config };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch CAT configuration.";
    return { error: msg };
  }
}

export async function updateCATConfigAction(
  config: Record<string, unknown>,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const updated = await AdminAdaptiveService.updateCATConfig(
      config,
      reason,
      authCheck.userEmail || "admin@system.local"
    );
    revalidatePath("/admin/adaptive");
    return { success: true, message: "CAT selection configuration updated successfully.", data: updated };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update CAT selection configuration.";
    return { error: msg };
  }
}

export async function getCATHealthAction(): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const health = await AdminAdaptiveService.getCATHealth();
    return { success: true, data: health };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch CAT health telemetry.";
    return { error: msg };
  }
}

export async function getItemInformationExplorerAction(
  targetTheta: number = 0.0,
  limit: number = 50
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const items = await AdminAdaptiveService.getItemInformationExplorer(targetTheta, limit);
    return { success: true, data: items };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to explore item information.";
    return { error: msg };
  }
}


export async function getStoppingConfigAction(): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const config = await AdminAdaptiveService.getStoppingConfig();
    return { success: true, data: config };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch stopping configuration.";
    return { error: msg };
  }
}

export async function updateStoppingConfigAction(
  config: Record<string, unknown>,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const updated = await AdminAdaptiveService.updateStoppingConfig(
      config,
      reason,
      authCheck.userEmail || "admin@system.local"
    );
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Stopping configuration updated successfully.", data: updated };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update stopping configuration.";
    return { error: msg };
  }
}

export async function getStoppingHealthAction(): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const health = await AdminAdaptiveService.getStoppingHealth();
    return { success: true, data: health };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch stopping health.";
    return { error: msg };
  }
}

export async function getPersonalizationConfigAction(): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const config = await AdminAdaptiveService.getPersonalizationConfig();
    return { success: true, data: config };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch personalization configuration.";
    return { error: msg };
  }
}

export async function updatePersonalizationConfigAction(
  config: Record<string, unknown>,
  reason: string
): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.configure" }) /* SEC-1B Q1: admin only */;
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const updated = await AdminAdaptiveService.updatePersonalizationConfig(
      config,
      reason,
      authCheck.userEmail || "admin@system.local"
    );
    revalidatePath("/admin/adaptive");
    return { success: true, message: "Personalization configuration updated successfully.", data: updated };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to update personalization configuration.";
    return { error: msg };
  }
}

export async function getPersonalizationHealthAction(): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const health = await AdminAdaptiveService.getPersonalizationHealth();
    return { success: true, data: health };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch personalization health.";
    return { error: msg };
  }
}

// ============================================================================
// PHASE 4D.6: ADAPTIVE ANALYTICS & ADMIN INTELLIGENCE ACTIONS
// ============================================================================

export async function getAdaptiveOverviewAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getAdaptiveOverview(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch adaptive overview.";
    return { error: msg };
  }
}

export async function getCandidateIntelligenceAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getCandidateIntelligence(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch candidate intelligence.";
    return { error: msg };
  }
}

export async function getCandidateAdaptiveDetailAction(userId: string, examId?: string): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getCandidateAdaptiveDetail(userId, examId);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch candidate detail.";
    return { error: msg };
  }
}

export async function getItemIntelligenceAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getItemIntelligence(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch item intelligence.";
    return { error: msg };
  }
}

export async function getCATIntelligenceAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getCATIntelligence(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch CAT intelligence.";
    return { error: msg };
  }
}

export async function getAbilityIntelligenceAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getAbilityIntelligence(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch ability intelligence.";
    return { error: msg };
  }
}

export async function getStoppingIntelligenceAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getStoppingIntelligence(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch stopping intelligence.";
    return { error: msg };
  }
}

export async function getPersonalizationIntelligenceAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getPersonalizationIntelligence(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch personalization intelligence.";
    return { error: msg };
  }
}

export async function getAlgorithmComparisonAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getAlgorithmComparison(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch algorithm comparison.";
    return { error: msg };
  }
}

export async function getAdaptiveHealthAction(filters?: Record<string, unknown>): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getAdaptiveHealth(filters);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch adaptive health.";
    return { error: msg };
  }
}

export async function getDataQualityDiagnosticsAction(): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getDataQualityDiagnostics();
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch data quality diagnostics.";
    return { error: msg };
  }
}

export async function getAttemptDiagnosticsAction(attemptId: string): Promise<AdminActionResult> {
  const featureGate = featureDisabledActionResult("ADAPTIVE");
  if (featureGate) return featureGate as never;
  const authCheck = await guardAdminAction({ permission: "adaptive.view" });
  if (!authCheck.ok) return authCheck;

  try {
    const { AdminAdaptiveService } = await import("@/services/admin-adaptive.service");
    const data = await AdminAdaptiveService.getAttemptDiagnostics(attemptId);
    return { success: true, data };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to fetch attempt diagnostics.";
    return { error: msg };
  }
}

