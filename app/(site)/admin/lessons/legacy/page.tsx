import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/require-admin";

export const dynamic = "force-dynamic";

/**
 * ADMIN-IA-1 legacy tab → ADMIN-UX-9 (owner, 14 Dec 2026): retired. Step 0 read the live data (READ ONLY): the retired
 * Content Studio held only the archived QA unit (1 inactive learning unit, 2 ARCHIVED test documents), so the
 * "Legacy (read only)" tab is gone from the nav. This old address stays a page (the SEC-1C inventory and
 * ADMIN_ONLY_ROUTES are unchanged) that runs the admin guard FIRST, then sends bookmarks to the Lessons list. Read nothing,
 * write nothing; the data stays as it is.
 */
export default async function LegacyLessonsPage() {
  await requireAdminPage({ permission: "lessons.edit", path: "/admin/lessons/legacy" }); // admin only
  redirect("/admin/lessons");
}
