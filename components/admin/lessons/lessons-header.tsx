import Link from "next/link";
import { StudioPageHeader, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";

/** ADMIN-UX-9: the Lessons list header — "Prompt templates" text button + ONE primary "New lesson". Server-safe. */
export function LessonsHeader() {
  return (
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
  );
}
