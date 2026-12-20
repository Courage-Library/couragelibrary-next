import React from "react";
import { ExamOnboardingService } from "@/services/exam-onboarding/exam-onboarding.service";
import { ConductingBodiesPanel } from "@/components/admin/exam-onboarding/conducting-bodies-panel";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { visibleBodies } from "@/lib/qa/fixtures";
import { loadBodyUsage } from "@/lib/admin/exams-list";

export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * ADMIN-UX-3: Exams › Conducting bodies — the section that sat at the bottom of /admin/exams, on its own tab. Same
 * guard as the exams list (staff + admin; staff read-only), same panel, same logo actions (admin-only on the server),
 * same QA-fixture rule (logo fixtures shown to QA identities only).
 */
export default async function AdminConductingBodiesPage() {
  const viewer = await requireAdminPage({ permission: "exams.edit", path: "/admin/exams/bodies" });
  const [orgs, usage] = await Promise.all([ExamOnboardingService.getConductingOrgs().catch(() => []), loadBodyUsage().catch(() => ({}))]);
  return <ConductingBodiesPanel orgs={visibleBodies(orgs, viewer.userEmail)} canEdit={viewer.can("exams.branding")} usage={usage} />;
}
