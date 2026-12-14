import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { LessonOverviewService } from "@/services/lessons/lesson-overview.service";
import { LessonList } from "@/components/admin/lessons/lesson-list";
import { StudioPageHeader, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";

export const metadata: Metadata = { title: "Lessons", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * CA-3 / CA-4 lessons; ADMIN-UX-9 (approved design #145): subject tabs, four counts, chips + search, one table with one
 * Open per row. The rows come from ONE batched read (LessonOverviewService.list); open a lesson to edit, check, publish.
 */
export default async function AdminLessonsPage() {
  await requireAdminPage({ path: "/admin/lessons" }); // admin only
  const r = await LessonOverviewService.list();
  return (
    <div className="space-y-5">
      <StudioPageHeader
        title="Lessons"
        description="One lesson per master-tree topic. Open a lesson to edit, check and publish it."
        primary={
          <Link href="/admin/lessons/new" className={studioPrimaryAction}>
            New lesson
          </Link>
        }
        actions={
          <Link href="/admin/prompts" className={studioQuietAction}>
            Prompt templates
          </Link>
        }
      />
      {r.success ? (
        <LessonList data={r.data} />
      ) : (
        <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-4 py-3 text-[13px] font-semibold text-danger-800">
          {r.error}
        </p>
      )}
    </div>
  );
}
