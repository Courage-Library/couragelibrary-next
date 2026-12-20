import React from "react";
import { redirect } from "next/navigation";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { ExamOnboardingService } from "@/services/exam-onboarding/exam-onboarding.service";
import { ExamReadinessService } from "@/services/exam-onboarding/exam-readiness.service";
import { ExamPage } from "@/components/admin/exam-page/exam-page";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { routePermission } from "@/lib/admin/nav";
import { listCategoryOptions } from "@/lib/exams/category-admin";
import { COMING_SOON_EXAMS } from "@/content/public-pages";
import { examLogo } from "@/lib/logos/exam-logo";
import { parseExamTab, type ExamSyllabusNumbers } from "@/lib/admin/exam-page";
import { visibleBodies } from "@/lib/qa/fixtures";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface PageProps {
  searchParams?: Promise<{ examId?: string; cycleId?: string; tab?: string; step?: string; new?: string }>;
}

/**
 * ADMIN-UX-17 (owner decision 160): the one exam page. Same address and guard as the wizard it replaced (staff + admin).
 * Read-only here: a failed read shows as "not available", never as zero. No exam chosen → the exams list (a new exam is
 * added there).
 */
export default async function AdminExamOnboardingPage({ searchParams }: PageProps) {
  const viewer = await requireAdminPage({ permission: "exams.edit", path: "/admin/exams/onboarding" });
  const params = searchParams ? await searchParams : {};
  const examId = params.examId?.trim();
  const requestedCycleId = params.cycleId?.trim();
  if (!examId) redirect("/admin/exams");

  const supabase = createAdminServerSupabaseClient();
  const [{ data: exam, error: examErr }, { data: cyclesData, error: cyclesErr }] = await Promise.all([
    supabase
      .from("exams")
      .select("id, org_id, title, slug, category, category_id, description, is_active, logo_override_path, logo_override_alt, conducting_org:conducting_orgs(name, logo_path, logo_alt)")
      .eq("id", examId)
      .maybeSingle(),
    supabase
      .from("exam_cycles")
      .select("id, cycle_year, notification_date, application_start_date, application_end_date")
      .eq("exam_id", examId)
      .order("cycle_year", { ascending: false }),
  ]);
  if (examErr || !exam) redirect("/admin/exams");

  const cycles = cyclesData ?? [];
  const cycle = cycles.find((c) => c.id === requestedCycleId) ?? cycles[0] ?? null;

  const [orgs, categories, posts, versions, verified, guides, report] = await Promise.all([
    ExamOnboardingService.getConductingOrgs(supabase).catch(() => []),
    listCategoryOptions().catch(() => []), // HOME-1: the exam category select
    supabase.from("exam_posts").select("*").eq("exam_id", examId).order("display_order", { ascending: true }),
    // Canonical syllabus (GAP2-4b): written in /admin/syllabus; no legacy exam_syllabi / exam_topics reads
    supabase.from("exam_syllabus_versions").select("id, status, is_active, exam_cycle_id").eq("exam_id", examId),
    supabase.from("exam_sources").select("id", { count: "exact", head: true }).eq("exam_id", examId).eq("verification_status", "SOURCE_VERIFIED"),
    ExamOnboardingService.getKnowledgeStatusMatrix(examId, cycle?.id, supabase).catch(() => null),
    ExamReadinessService.evaluateReadiness(examId, cycle?.id, supabase),
  ]);

  let syllabus: ExamSyllabusNumbers = { publishedVersions: null, drafts: null, unitsLinked: null };
  if (!versions.error) {
    const all = versions.data ?? [];
    const live = all.filter((v) => v.status === "PUBLISHED" && v.is_active && (!v.exam_cycle_id || v.exam_cycle_id === cycle?.id));
    const units = live.length
      ? await supabase
          .from("exam_syllabus_nodes")
          .select("id, exam_syllabus_canonical_mappings!inner(id)", { count: "exact", head: true })
          .in("syllabus_version_id", live.map((v) => v.id))
          .eq("node_kind", "UNIT")
          .not("exam_syllabus_canonical_mappings.canonical_node_id", "is", null)
      : { count: 0, error: null };
    syllabus = { publishedVersions: live.length, drafts: all.filter((v) => v.status === "DRAFT").length, unitsLinked: units.error ? null : units.count };
  }

  const org = exam.conducting_org;
  const override = { path: exam.logo_override_path, alt: exam.logo_override_alt };
  // QA-only bodies stay out of the list for everyone else; the exam's own body is always in it
  const bodies = visibleBodies(orgs, viewer.userEmail);
  const own = orgs.find((o) => o.id === exam.org_id);

  return (
    <ExamPage
      key={exam.id}
      exam={{
        id: exam.id,
        title: exam.title,
        slug: exam.slug,
        orgId: exam.org_id ?? "",
        categoryId: categories.some((c) => c.id === exam.category_id) ? (exam.category_id ?? "") : "",
        description: exam.description ?? "",
        isActive: Boolean(exam.is_active),
        bodyName: org?.name ?? null,
        categoryName: categories.find((c) => c.id === exam.category_id)?.name ?? exam.category ?? null,
        logo: examLogo({ override, org: org ? { path: org.logo_path, alt: org.logo_alt } : null }),
        logoOverride: examLogo({ override }),
        viewable: Boolean(exam.is_active) || COMING_SOON_EXAMS.some((c) => c.slug === exam.slug),
      }}
      can={{
        publish: viewer.can("exams.publish"),
        archive: viewer.can("exams.archive"),
        delete: viewer.can("exams.delete"),
        logo: viewer.can("exams.branding"),
        coverage: viewer.can(routePermission("/admin/coverage") ?? "system.view"),
      }}
      isNew={params.new === "1"}
      initialTab={parseExamTab(params.tab, params.step)}
      orgs={own && !bodies.includes(own) ? [own, ...bodies] : bodies}
      categories={categories}
      cycle={
        cycle && {
          id: cycle.id,
          cycleYear: cycle.cycle_year,
          notificationDate: cycle.notification_date,
          applicationStartDate: cycle.application_start_date,
          applicationEndDate: cycle.application_end_date,
        }
      }
      cycleUnreadable={Boolean(cyclesErr)}
      posts={posts.error ? null : (posts.data ?? []).map((p) => ({
        id: p.id,
        examId: p.exam_id,
        postName: p.post_name,
        postCode: p.post_code,
        department: p.department,
        ministry: p.ministry,
        classificationGroup: p.classification_group,
        isGazetted: Boolean(p.is_gazetted),
        payLevel: p.pay_level,
      }))}
      syllabus={syllabus}
      guides={guides}
      sourcesVerified={verified.error ? null : verified.count}
      report={report}
    />
  );
}
