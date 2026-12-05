import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminSchedulesManager } from "@/components/admin/admin-schedules-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{ category?: string }>;
}

export default async function AdminSchedulesPage({ searchParams }: Props) {
  await requireAdminPage({ allowStaff: true, path: "/admin/exams/cycles" });
  const params = await searchParams;
  const categoryFilter = params.category;

  const [schedules, categories, dailyProgramData] = await Promise.all([
    AdminService.getAdminSchedules(categoryFilter),
    AdminService.getAdminCategories({ includeDrafts: true }), // ADMIN-DRAFT-EXAMS: draft exams too (setup before go-live)
    AdminService.getAdminDailyMockProgram(categoryFilter),
  ]);

  return (
    <AdminSchedulesManager
      schedules={schedules}
      categories={categories}
      dailyProgramData={dailyProgramData}
      currentCategory={categoryFilter}
    />
  );
}
