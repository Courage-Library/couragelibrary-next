import React from "react";
import type { Metadata } from "next";
import { AdminService } from "@/services/admin.service";
import { AdminBulkImportStudio } from "@/components/admin/admin-bulk-import-studio";
import { AddQuestionsShell } from "@/components/admin/questions/question-ui";
import { requireAdminPage } from "@/lib/auth/require-admin";

export const metadata: Metadata = { title: "Bulk import questions | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * ADMIN-UX-11 — Questions › Add questions › BULK IMPORT (was /admin/questions/import; that address redirects here).
 * The importer's mechanism is unchanged (owner D1): the same actions, the same checks, imported rows land as DRAFTS and
 * only an admin can import (staff can prepare and check).
 */
export default async function AdminBulkImportPage() {
  await requireAdminPage({ allowStaff: true, path: "/admin/questions/add/bulk" });
  const [categories, sections] = await Promise.all([
    // EXAM-QUESTION-LINK-1 (decision #91): questions are exam-specific — a draft exam's bank (SSC GD) is imported before go-live
    AdminService.getAdminCategories({ includeDrafts: true }),
    AdminService.getAdminSections(),
  ]);

  return (
    <AddQuestionsShell active="bulk">
      <AdminBulkImportStudio
        categories={categories}
        sections={sections}
      />
    </AddQuestionsShell>
  );
}
