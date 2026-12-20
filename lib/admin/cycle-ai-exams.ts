import "server-only";
/**
 * CYCLE-AI-PREFILL: what the "Fill from AI" prompt needs about each exam of the Exams › Cycles picker — short name (the
 * exam title), full name, conducting body and the official websites from the owner's list (lib/admin/cycle-ai-sources.ts).
 * Read-only, admin + staff (the page's own guard), NEVER-THROW: any failure = no AI fill (the form works as before).
 */
import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { fullNameFor, sourceEntryFor, type CycleAiExam } from "@/lib/admin/cycle-ai-sources";

/** exam id → its AI facts, for the given exam ids */
export async function loadCycleAiExams(examIds: string[]): Promise<Record<string, CycleAiExam>> {
  const auth = await guardAdminAction({ permission: "exams.edit" });
  if (!auth.ok || examIds.length === 0) return {};
  try {
    const { data, error } = await createAdminServerSupabaseClient()
      .from("exams")
      .select("id, title, slug, conducting_org:conducting_orgs(name, slug)")
      .in("id", examIds.slice(0, 1000));
    if (error || !data) return {};
    const out: Record<string, CycleAiExam> = {};
    for (const r of data) {
      const org: { name: string | null; slug: string | null } | null = r.conducting_org ?? null;
      const id = { title: r.title, slug: r.slug, orgName: org?.name ?? null, orgSlug: org?.slug ?? null };
      const entry = sourceEntryFor(id);
      out[r.id] = { shortName: r.title.trim(), fullName: fullNameFor(id, entry), body: (org?.name ?? "").trim() || entry?.body || "", domains: entry ? [...entry.domains] : null };
    }
    return out;
  } catch {
    return {};
  }
}
