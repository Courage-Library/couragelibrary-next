"use server";

import { redirect } from "next/navigation";
import { AssessmentService } from "@/services/assessment.service";
import { getServerSession } from "@/lib/auth/session";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { parseChoiceForm } from "@/lib/mocks/choice";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * SECTION-CHOICE-GROUP: the instructions page's Start on a mock with "choose one" sections. The radios (one per group)
 * go to startOrResumeAttempt, which re-checks them on the server (one available member per group; the database checks
 * again at the insert). An in-progress attempt is resumed as it is (a new choice is ignored). A refused choice comes
 * back to the instructions page with a message; nothing is created.
 */
export async function startMockWithChoiceAction(formData: FormData): Promise<void> {
  const testId = String(formData.get("testId") || "");
  if (!UUID_RE.test(testId)) redirect("/mock-tests");
  const auth = await getServerSession();
  if (auth.state !== "user") redirect(loginRedirectPath(`/mock-tests/${testId}`));
  const session = await AssessmentService.startOrResumeAttempt(testId, auth.user.id, { choice: parseChoiceForm(formData.entries()) });
  if (!session) redirect(`/mock-tests/${testId}?choice=refused`);
  redirect(`/mock-tests/${session.attemptId}/take`);
}
