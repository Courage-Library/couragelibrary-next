import { notFound } from "next/navigation";
import { UnsentAnswersNotice } from "@/components/assessment/unsent-answers-notice";

/**
 * RESIL-MOCK R7 test fixture: the result page's "answers not received" notice with a made-up attempt id, for the local
 * page check (scripts/live/test_resil_mock_pages.cjs S-5): the check puts answers on this device (localStorage) and fakes
 * GET /api/assessment/attempt-state. Exists only in a build made with EXAM_UX_FIXTURE=1 — never in a deployed build — and
 * a 404 on production anyway. No server read.
 */
export const dynamic = "force-dynamic";

export default function UnsentNoticeFixturePage() {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  return (
    <div className="py-8">
      <UnsentAnswersNotice attemptId="fx000000-0000-4000-8000-000000000000" />
      <p data-result-fixture="">Result</p>
    </div>
  );
}
