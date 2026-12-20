import React from "react";
import type { Metadata } from "next";
import { AdminService } from "@/services/admin.service";
import { AdminBulkImportStudio } from "@/components/admin/admin-bulk-import-studio";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";
import { loadRecentImports } from "@/lib/admin/bulk-import-reads";

export const metadata: Metadata = { title: "Bulk importer | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * ADMIN-UX-11 — the bulk importer (was /admin/questions/import; that address redirects here).
 * BULK-IMPORTER-2 (decision 157): its OWN page — Content / Questions / Add questions / Bulk importer (lib/admin/nav.ts
 * NavTab.pages), no Add questions title or tabs above it. Same address, same staff guard. The importer's mechanism is
 * unchanged (owner D1): the same actions, the same 5 checks, imported rows land as DRAFTS and only an admin can import
 * (staff can prepare and check). The extra data on this page is read-only (lib/admin/bulk-import-reads.ts).
 */
export default async function AdminBulkImportPage() {
  const ctx = await requireAdminPage({ permission: "questions.add", path: "/admin/questions/add/bulk" });
  const [categories, sections, meta, recent] = await Promise.all([
    // EXAM-QUESTION-LINK-1 (decision #91): questions are exam-specific — a draft exam's bank (SSC GD) is imported before go-live
    AdminService.getAdminCategories({ includeDrafts: true }),
    AdminService.getAdminSections(),
    loadPickerMeta(),
    loadRecentImports(createAdminServerSupabaseClient(), ctx.userId),
  ]);
  // the shared exam picker (owner #7) over the SAME exam list the page always offered (its value stays the exam slug)
  const pickerExams = toPickerExams(categories.map((c) => ({ id: c.id, title: c.title, slug: c.slug, isActive: c.isActive })), meta);

  return <AdminBulkImportStudio categories={categories} sections={sections} pickerExams={pickerExams} initialRecent={recent} />;
}
