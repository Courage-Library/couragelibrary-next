import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import { loadLiveVersionCounts, type SyllabusVersionCounts } from "@/lib/syllabus/version-counts";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { buildSyllabusSetup, type SyllabusSetup } from "@/lib/syllabus/setup";
import { NewDraftMenu } from "@/components/admin/syllabus/new-draft-menu";
import { SyllabusVersionList } from "@/components/admin/syllabus/version-list";
import type { SyllabusVersionRow } from "@/types/syllabus";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Syllabus | Courage Library Admin",
  robots: { index: false, follow: false },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GAP2-4b: syllabus versions per exam (admin and staff; publish / archive are admin-only).
 * ADMIN-UX-2 (owner decision 134): the exam picker updates the page on change (GET form fallback without JS); "New draft"
 * holds every way to start a draft; the draft in progress and the live version(s) are cards; the live counts are read
 * here, server-side (lib/syllabus/version-counts). Every action still authorizes itself on the server.
 */
export default async function AdminSyllabusPage({ searchParams }: { searchParams: Promise<{ exam?: string }> }) {
  const ctx = await requireAdminPage({ permission: "syllabus.edit", path: "/admin/syllabus" });
  const { exam } = await searchParams;
  const supabase = await createServerSupabaseClient();
  // Exams and cycles include INACTIVE ones (drafting happens before an exam goes live); the session client only
  // sees active exams, so these read-only lookups use the service role after the page guard. Versions are read with
  // the caller's session (admin / staff RLS read policy).
  const admin = createAdminServerSupabaseClient();

  const [{ data: exams }, { data: categories }] = await Promise.all([
    admin.from("exams").select("id, slug, title, is_active, category_id").order("title"),
    admin.from("exam_categories").select("id, name, display_order, is_internal"),
  ]);
  // ADMIN-UX-2 fixes (decision 134): internal (QA) exams are left out of the picker — the /admin/exams rule (the exam's
  // category is_internal). A direct ?exam= link to one still opens it (D3); it is just never offered in the list.
  const catOf = new Map((categories ?? []).map((c) => [c.id, c]));
  const isInternal = (e: { category_id: string | null }) => Boolean(e.category_id && catOf.get(e.category_id)?.is_internal);
  const allExams = exams ?? [];
  const examList = allExams.filter((e) => !isInternal(e));
  const selected =
    allExams.find((e) => e.id === exam) ?? (UUID_RE.test(exam ?? "") ? null : (examList.find((e) => e.is_active) ?? examList[0] ?? null));
  const toPicker = (e: (typeof allExams)[number]): PickerExam => {
    const c = e.category_id ? catOf.get(e.category_id) : undefined;
    return { id: e.id, title: e.title, isActive: e.is_active, categoryId: c ? c.id : null, categoryName: c?.name ?? null, categoryOrder: c?.display_order ?? 0 };
  };
  const pickerExams = [...examList, ...(selected && isInternal(selected) ? [selected] : [])].map(toPicker);
  // RBAC-FIX R-A: intake / exam-syllabus / map tools need syllabus.intake; publish and archive need syllabus.publish
  const isAdmin = ctx.can("syllabus.intake");
  const canPublish = ctx.can("syllabus.publish");

  let versions: SyllabusVersionRow[] = [];
  let cycles: Array<{ id: string; cycle_year: number }> = [];
  const publishers: Record<string, { name: string; at: string }> = {};
  const counts: Record<string, SyllabusVersionCounts | null> = {};
  let loadError = false;
  let setup: SyllabusSetup | null = null;
  if (selected) {
    const [vRes, cRes] = await Promise.all([
      supabase
        .from("exam_syllabus_versions")
        .select("id, exam_id, exam_cycle_id, tier, version_number, version_tag, status, source_kind, is_active, created_at, published_at, archived_at, supersedes_version_id")
        .eq("exam_id", selected.id)
        .order("version_number", { ascending: false }),
      admin.from("exam_cycles").select("id, cycle_year").eq("exam_id", selected.id).order("cycle_year", { ascending: false }),
    ]);
    loadError = Boolean(vRes.error || cRes.error);
    versions = (vRes.data ?? []) as SyllabusVersionRow[];
    cycles = cRes.data ?? [];
    // ADMIN-UX-2 fixes: does the exam have a pattern? (read-only; the exam-by-exam screen's own rule: any exam_patterns row
    // in one of the exam's cycles). Unreadable → no steps (the plain empty text instead).
    const pRes = cycles.length
      ? await admin.from("exam_patterns").select("exam_cycle_id").in("exam_cycle_id", cycles.map((c) => c.id))
      : { data: [] as Array<{ exam_cycle_id: string }>, error: null };
    if (!pRes.error)
      setup = buildSyllabusSetup({
        examId: selected.id,
        examSlug: selected.slug,
        cycles,
        patternCycleIds: new Set((pRes.data ?? []).map((p) => p.exam_cycle_id)),
        isAdmin,
      });
    const publishedIds = versions.filter((v) => v.published_at).map((v) => v.id);
    const liveVersions = versions.filter((v) => v.status === "PUBLISHED" && v.is_active);
    const loadPublishers = async () => {
      if (!publishedIds.length) return;
      // Who published: the SYLLABUS_PUBLISH audit rows (service role, after the page guard). SYLLABUS-UI-1: shown as
      // the publisher's display name (user_profiles.full_name), never the e-mail; unknown → "an admin".
      const { data: audits } = await admin
        .from("admin_audit_logs")
        .select("target_id, actor_id, created_at")
        .eq("action_type", "SYLLABUS_PUBLISH")
        .in("target_id", publishedIds);
      const actorIds = [...new Set((audits ?? []).map((a) => a.actor_id).filter(Boolean))] as string[];
      const { data: profiles } = actorIds.length ? await admin.from("user_profiles").select("id, full_name").in("id", actorIds) : { data: [] };
      const nameOf = new Map((profiles ?? []).map((p) => [p.id, String(p.full_name ?? "").trim()]));
      for (const a of audits ?? []) if (a.target_id) publishers[a.target_id] = { name: (a.actor_id && nameOf.get(a.actor_id)) || "an admin", at: a.created_at };
    };
    // ADMIN-UX-2: the tiles count exactly the card's version (read model, else the exact-version fallback)
    const [, liveCounts] = await Promise.all([loadPublishers(), Promise.all(liveVersions.map((v) => loadLiveVersionCounts(supabase, v)))]);
    liveVersions.forEach((v, i) => {
      counts[v.id] = liveCounts[i] ?? null;
    });
  }

  return (
    <div className="flex flex-col gap-6 font-sans text-cl-charcoal">
      <StudioPageHeader
        title="Syllabus"
        description="One published syllabus per exam. Drafts are edited, then published."
        picker={<ExamPicker exams={pickerExams} selectedId={selected?.id ?? ""} action="/admin/syllabus" />}
        primary={
          selected && (
            <NewDraftMenu
              key={selected.id}
              exam={{ id: selected.id, slug: selected.slug, title: selected.title }}
              cycles={cycles}
              versions={versions}
              isAdmin={isAdmin}
              setup={setup}
            />
          )
        }
      />

      {!selected ? (
        <p className="text-body text-cl-slate">No exams found.</p>
      ) : (
        <SyllabusVersionList
          key={selected.id}
          exam={{ id: selected.id, slug: selected.slug, title: selected.title }}
          cycles={cycles}
          versions={versions}
          publishers={publishers}
          counts={counts}
          isAdmin={canPublish}
          loadError={loadError}
          setup={setup}
        />
      )}
      <p className="text-body-sm text-cl-slate" data-taxonomy-footer="">
        Topic names are managed in{" "}
        <Link href="/admin/master-tree" className="focus-ring rounded-badge font-medium text-cl-blue-text underline underline-offset-2">
          Taxonomy
        </Link>
        .
      </p>
    </div>
  );
}
