"use server";

/**
 * QUESTION-SUBTOPIC-MAP (migration 164) — Questions › Subtopics server actions. Admin + staff (the question bank's
 * people): guard first, then SubtopicMapService (guards again; the service-role client server-side only). Suggestions are
 * only ever stored PENDING; the one writer of questions.subtopic_id is fn_question_subtopic_apply (audited, one row per
 * question; it refuses a subtopic of another topic). The actor is the signed-in user, never an argument.
 */
import { revalidatePath } from "next/cache";
import { guardAdminAction, sanitizeActionResult } from "@/lib/auth/require-admin";
import { SubtopicMapService, type ApplyItem } from "@/services/questions/subtopic-map.service";

const PATH = "/admin/questions/subtopics";

export async function suggestSubtopicKeywordsAction() {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const r = await SubtopicMapService.suggestKeywords();
  if (r.success) revalidatePath(PATH);
  return sanitizeActionResult("suggestSubtopicKeywordsAction", r);
}

export async function subtopicAiPromptAction(topicId: string) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("subtopicAiPromptAction", await SubtopicMapService.aiPrompt(String(topicId ?? "")));
}

export async function storeSubtopicAiAction(topicId: string, json: string) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const r = await SubtopicMapService.storeAi(String(topicId ?? ""), String(json ?? ""));
  if (r.success) revalidatePath(PATH);
  return sanitizeActionResult("storeSubtopicAiAction", r);
}

export async function applySubtopicsAction(items: ApplyItem[]) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const r = await SubtopicMapService.apply(Array.isArray(items) ? items : []);
  if (r.success) {
    revalidatePath(PATH);
    revalidatePath("/admin/questions");
  }
  return sanitizeActionResult("applySubtopicsAction", r);
}
