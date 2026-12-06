import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminMockTestsManager, MockTestItem } from "@/components/admin/admin-mock-tests-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{
    category?: string;
    pattern?: string;
  }>;
}

export default async function AdminMockTestsPage({ searchParams }: Props) {
  await requireAdminPage({ allowStaff: true, path: "/admin/mock-tests" });
  const params = await searchParams;
  const categoryFilter = params.category;
  const patternFilter = params.pattern;

  const [tests, categories, patterns] = await Promise.all([
    AdminService.getAdminMockTests(patternFilter, categoryFilter),
    AdminService.getAdminCategories(),
    AdminService.getAdminPatterns(categoryFilter),
  ]);

  return (
    <AdminMockTestsManager
      tests={tests as unknown as MockTestItem[]}
      categories={categories}
      // PATTERN-INACTIVE-LIST: the admin pattern list now includes inactive patterns; mock creation offers ACTIVE only
      patterns={patterns.filter((p) => p.isActive)}
      currentCategory={categoryFilter}
      currentPattern={patternFilter}
    />
  );
}
