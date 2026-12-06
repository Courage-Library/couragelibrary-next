import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminBulkImportStudio } from "@/components/admin/admin-bulk-import-studio";
import { requireAdminPage } from "@/lib/auth/require-admin";

export const dynamic = "force-dynamic";

export const revalidate = 0;

export default async function AdminBulkImportPage() {
  await requireAdminPage({ allowStaff: true, path: "/admin/questions/import" });
  const [categories, sections] = await Promise.all([
    // EXAM-QUESTION-LINK-1 (decision #91): questions are exam-specific — a draft exam's bank (SSC GD) is imported before go-live
    AdminService.getAdminCategories({ includeDrafts: true }),
    AdminService.getAdminSections(),
  ]);

  return (
    <AdminBulkImportStudio
      categories={categories}
      sections={sections}
    />
  );
}
