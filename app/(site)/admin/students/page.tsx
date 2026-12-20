import React from "react";
import { AdminUsersManager } from "@/components/admin/admin-users-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadStudentDirectory } from "@/lib/admin/students-directory";
import { parseStudentQuery } from "@/lib/admin/students-core";

export const dynamic = "force-dynamic";

export const revalidate = 0;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage({ permission: "students.view_basic", path: "/admin/students" }); // SEC-1C: admin only
  const sp = await searchParams;
  // ADMIN-UX-13 (item 149): ONE bounded scan (service role, server-only) → the counts AND the list; only plain rows reach the client
  const view = await loadStudentDirectory(parseStudentQuery(sp));
  const student = typeof sp.student === "string" && UUID.test(sp.student) ? sp.student : null;

  return <AdminUsersManager view={view} nowMs={Date.now()} initialStudentId={student} />;
}
