import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminPatternsManager, type PatternCycleOption } from "@/components/admin/admin-patterns-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{ category?: string }>;
}

export default async function AdminPatternsPage({ searchParams }: Props) {
  await requireAdminPage({ allowStaff: true, path: "/admin/mock-tests/patterns" });
  const params = await searchParams;
  const categoryFilter = params.category;

  // EXAM-INTAKE-1 E2: the cycles a new pattern can be attached to (read-only, after the page guard; inactive exams too)
  const admin = createAdminServerSupabaseClient();
  const [patterns, categories, cyclesRes] = await Promise.all([
    AdminService.getAdminPatterns(categoryFilter),
    AdminService.getAdminCategories({ includeDrafts: true }), // ADMIN-DRAFT-EXAMS: draft exams too (setup before go-live)
    admin.from("exam_cycles").select("id, exam_id, cycle_year, status").order("cycle_year", { ascending: false }),
  ]);
  const cycles: PatternCycleOption[] = (cyclesRes.data ?? []).map((c) => ({ id: c.id, examId: c.exam_id, year: c.cycle_year, status: c.status }));

  return (
    <AdminPatternsManager
      patterns={patterns}
      categories={categories}
      cycles={cycles}
      currentCategory={categoryFilter}
    />
  );
}
