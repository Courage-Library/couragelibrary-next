import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import type { ExamListRow, ExamSetup } from "./exams-list-core";

/**
 * ADMIN-UX-3 (owner, approved Step 0 choice 1B): the read model of /admin/exams. READ ONLY, service role, called only
 * from the admin exam pages AFTER requireAdminPage. No new database objects; it replaces the old per-exam readiness
 * evaluation (≈10 queries per exam) with a few batched reads. The Setup values use the same definitions as the rest of
 * the product:
 *   pattern    an active exam_patterns row on one of the exam's cycles         (ADMIN-DRAFT-EXAMS, admin.service.ts)
 *   syllabus   an exam_syllabus_versions row with status PUBLISHED, is_active  (coverage.service.ts)
 *   questions  questions of the exam with status PUBLISHED (exact head count per exam — no 1000-row cut)
 *   mocks      mock_tests status 'published', not dynamic, of the exam's templates (what students see, server-reads.ts)
 * A failed setup read leaves that value null (the chip shows "—"); a failed exams read throws (the page says so).
 * Internal (QA) exams = exams whose category is_internal; the page hides them unless ?internal=1.
 */

type Db = AppSupabaseClient;

interface ExamRow {
  id: string;
  title: string;
  slug: string;
  is_active: boolean;
  category_id: string | null;
  logo_override_path: string | null;
  logo_override_alt: string | null;
  conducting_org: { id: string; name: string; logo_path: string | null; logo_alt: string | null } | Array<{ id: string; name: string; logo_path: string | null; logo_alt: string | null }> | null;
}

export class AdminExamsReadError extends Error {
  constructor() {
    super("ADMIN_EXAMS_READ_FAILED");
    this.name = "AdminExamsReadError";
  }
}

async function readExams(db: Db): Promise<ExamRow[]> {
  const r = await pageAll((from, to) =>
    db
      .from("exams")
      .select("id, title, slug, is_active, category_id, logo_override_path, logo_override_alt, conducting_org:conducting_orgs(id, name, logo_path, logo_alt)")
      .order("id")
      .range(from, to),
  );
  if (r.error || r.truncated) throw new AdminExamsReadError();
  return r.data as ExamRow[];
}

async function readCategories(db: Db) {
  return db.from("exam_categories").select("id, name, display_order, is_internal");
}

/** exam id → value, or null when the read failed */
type ById<T> = Map<string, T> | null;

async function patterns(db: Db, ids: string[]): Promise<{ hasPattern: ById<boolean>; cycles: ById<{ id: string; year: number }> }> {
  const { data, error } = await db.from("exam_cycles").select("id, exam_id, cycle_year, exam_patterns(id, is_active)").in("exam_id", ids).order("cycle_year", { ascending: false });
  if (error || !data) return { hasPattern: null, cycles: null };
  const hasPattern = new Map<string, boolean>();
  const cycles = new Map<string, { id: string; year: number }>();
  for (const c of data) {
    if (!cycles.has(c.exam_id)) cycles.set(c.exam_id, { id: c.id, year: c.cycle_year }); // the latest cycle (as the readiness view picks it)
    if ((c.exam_patterns ?? []).some((p) => p.is_active)) hasPattern.set(c.exam_id, true);
  }
  return { hasPattern, cycles };
}

async function syllabus(db: Db, ids: string[]): Promise<ById<boolean>> {
  const { data, error } = await db.from("exam_syllabus_versions").select("exam_id").in("exam_id", ids).eq("status", "PUBLISHED").eq("is_active", true);
  if (error || !data) return null;
  return new Map(data.map((v) => [v.exam_id, true]));
}

async function questions(db: Db, ids: string[]): Promise<ById<number>> {
  const counts = await Promise.all(
    ids.map(async (id) => {
      const { count, error } = await db.from("questions").select("id", { count: "exact", head: true }).eq("exam_id", id).eq("status", "PUBLISHED");
      return error || count === null ? null : ([id, count] as const);
    }),
  );
  if (counts.some((c) => c === null)) return null;
  return new Map(counts as Array<readonly [string, number]>);
}

async function mocks(db: Db, ids: string[]): Promise<ById<number>> {
  const t = await db.from("mock_templates").select("id, exam_id").in("exam_id", ids);
  if (t.error || !t.data) return null;
  const examOf = new Map(t.data.map((x) => [x.id, x.exam_id]));
  const out = new Map<string, number>();
  if (!examOf.size) return out;
  const m = await pageAll<{ template_id: string }>((from, to) =>
    db.from("mock_tests").select("id, template_id").in("template_id", [...examOf.keys()]).eq("status", "published").eq("is_dynamic", false).order("id").range(from, to),
  );
  if (m.error || m.truncated) return null;
  for (const r of m.data) {
    const exam = examOf.get(r.template_id);
    if (exam) out.set(exam, (out.get(exam) ?? 0) + 1);
  }
  return out;
}

async function guides(db: Db, ids: string[]): Promise<Map<string, number>> {
  // the same count the old card showed ("N published guides"); a failed read counts 0, as before
  const { data } = await db.from("exam_knowledge_documents").select("exam_id, status, current_published_version_id").in("exam_id", ids);
  const out = new Map<string, number>();
  for (const d of data ?? []) if (d.status === "PUBLISHED" && d.current_published_version_id) out.set(d.exam_id, (out.get(d.exam_id) ?? 0) + 1);
  return out;
}

const val = <T,>(m: ById<T>, id: string, missing: T): T | null => (m === null ? null : (m.get(id) ?? missing));

/** Every exam (internal ones included, flagged) as list rows. The page filters and sorts them (exams-list-core). */
export async function loadAdminExamsList(): Promise<ExamListRow[]> {
  const db = createAdminServerSupabaseClient();
  // Both reads are async functions, so a throw in either becomes a rejection Promise.all handles (no orphaned promise). SEC1C-LIVE
  const [exams, cats] = await Promise.all([readExams(db), readCategories(db)]);
  if (cats.error) throw new AdminExamsReadError();
  if (!exams.length) return [];
  const ids = exams.map((e) => e.id);
  const [p, s, q, m, g] = await Promise.all([patterns(db, ids), syllabus(db, ids), questions(db, ids), mocks(db, ids), guides(db, ids)]);
  const catById = new Map((cats.data ?? []).map((c) => [c.id, c]));
  return exams.map((e) => {
    const org = Array.isArray(e.conducting_org) ? e.conducting_org[0] : e.conducting_org;
    const cat = e.category_id ? catById.get(e.category_id) : undefined;
    const setup: ExamSetup = { pattern: val(p.hasPattern, e.id, false), syllabus: val(s, e.id, false), questions: val(q, e.id, 0), mocks: val(m, e.id, 0) };
    return {
      id: e.id,
      title: e.title,
      slug: e.slug,
      isActive: Boolean(e.is_active),
      isInternal: Boolean(cat?.is_internal),
      category: { id: cat?.id ?? null, name: cat?.name ?? "No category", order: cat?.display_order ?? Number.MAX_SAFE_INTEGER },
      body: { id: org?.id ?? "", name: org?.name ?? "No conducting body", logoPath: org?.logo_path ?? null, logoAlt: org?.logo_alt ?? null },
      logoOverridePath: e.logo_override_path ?? null,
      logoOverrideAlt: e.logo_override_alt ?? null,
      cycle: p.cycles?.get(e.id) ?? null,
      guides: g.get(e.id) ?? 0,
      setup,
    };
  });
}

/** Conducting bodies tab: per body, how many exams use it and one exam title for the logo preview (as before). */
export async function loadBodyUsage(): Promise<Record<string, { count: number; firstExamTitle: string | null }>> {
  const db = createAdminServerSupabaseClient();
  const r = await pageAll<{ id: string; org_id: string; title: string; is_active: boolean }>((from, to) =>
    db.from("exams").select("id, org_id, title, is_active").order("id").range(from, to),
  );
  if (r.error || r.truncated) throw new AdminExamsReadError();
  const u: Record<string, { count: number; firstExamTitle: string | null }> = {};
  for (const e of r.data) {
    if (!e.org_id) continue;
    u[e.org_id] ??= { count: 0, firstExamTitle: null };
    u[e.org_id].count += 1;
    if (!u[e.org_id].firstExamTitle || e.is_active) u[e.org_id].firstExamTitle = e.title;
  }
  return u;
}
