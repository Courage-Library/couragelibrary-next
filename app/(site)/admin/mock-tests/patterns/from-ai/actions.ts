"use server";

/**
 * PATTERN-INTAKE-1 P2 — "Pattern from AI" server action. Same people as createPatternAction (admin + staff): guard first,
 * then PatternIntakeService.create (checks the paste again; fn_exam_pattern_intake_create checks a third time and creates
 * the patterns INACTIVE + sections + a DRAFT selection process in one transaction, audited). Never activates anything.
 */
import { revalidatePath } from "next/cache";
import { guardAdminAction, sanitizeActionResult } from "@/lib/auth/require-admin";
import { PatternIntakeService } from "@/services/patterns/pattern-intake.service";

export async function createPatternFromAiAction(input: { examId: string; cycleId: string; json: string }) {
  const a = await guardAdminAction({ permission: "mocks.edit" });
  if (!a.ok) return a;
  const r = await PatternIntakeService.create({ examId: String(input?.examId ?? ""), cycleId: String(input?.cycleId ?? ""), json: String(input?.json ?? "") });
  if (r.success) {
    revalidatePath("/admin/mock-tests/patterns");
    revalidatePath("/admin/mock-tests/sections");
  }
  return sanitizeActionResult("createPatternFromAiAction", r);
}
