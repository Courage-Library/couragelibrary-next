import { notFound } from "next/navigation";

/**
 * RESIL-MOCK R6 test fixture: a page INSIDE the exam console's route group that fails while rendering, so the local page
 * check (scripts/live/test_resil_mock_pages.cjs S-4) sees the exam error screen (app/(exam)/error.tsx): no "Go Home",
 * a working "Resume test". Exists only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a
 * deployed build — and a 404 on production anyway. Reads nothing. ?ok=1 renders a plain page (the "after resume" state).
 */
export const dynamic = "force-dynamic";

export default async function ExamErrorFixturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  if (sp.ok !== "1") throw new Error("RESIL-MOCK fixture: the exam screen failed while rendering");
  return <p data-exam-fixture-ok="">The test screen loaded.</p>;
}
