import React from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminService } from "@/services/admin.service";
import { AdminPatternPage } from "@/components/admin/admin-sections-manager";
import { TaxonomyService } from "@/services/taxonomy/taxonomy.service";
import { requireAdminPage } from "@/lib/auth/require-admin";

export const metadata: Metadata = { title: "Pattern | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export const revalidate = 0;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ADMIN-UX-12 (owner design 148): one pattern's page — its facts and its sections (moved here from the retired Sections
 * tab; /admin/mock-tests/sections and /admin/sections redirect to Patterns, owner D4). Same people as Patterns (admin +
 * staff), same reads (AdminService.getAdminPatterns / getAdminSections, service role after the guard), same server
 * actions (createSectionAction / updateSectionAction / deleteSectionAction — unchanged). An unknown or malformed id goes
 * back to Patterns (never a 404: SEC1C-LIVE).
 */
export default async function AdminPatternDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" });
  const { id } = await params;
  if (!UUID.test(id || "")) redirect("/admin/mock-tests/patterns");

  const [patterns, sections, subjectNodes, mocks] = await Promise.all([
    AdminService.getAdminPatterns(),
    AdminService.getAdminSections(id),
    TaxonomyService.listNodesByType("SUBJECT", { activeOnly: true }),
    AdminService.getAdminMockTests(id), // admin-only read (ADMIN-UX-12 D1): drafts + published on this pattern
  ]);
  const pattern = patterns.find((p) => p.id === id);
  if (!pattern) redirect("/admin/mock-tests/patterns");
  const subjects = subjectNodes.success ? subjectNodes.data.map((s) => ({ id: s.id, name: s.name })) : [];

  return (
    <AdminPatternPage
      pattern={pattern}
      // only this pattern's own sections
      sections={sections.filter((s) => s.patternId === id)}
      subjects={subjects}
      mockCount={mocks.length}
    />
  );
}
