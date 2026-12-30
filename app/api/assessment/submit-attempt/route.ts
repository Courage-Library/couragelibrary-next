import { AssessmentService } from "@/services/assessment.service";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Submit an attempt (scored on the server). MOCK-RULES-1 P1: fixed codes only, never exception text — a thrown error is
 * logged on the server and answered as 500 SUBMIT_FAILED; a body without a string attemptId is 400 INVALID_INPUT. The
 * player reads only success + resultId and keeps the answers on the device on any failure.
 */
export async function POST(request: NextRequest) {
  let attemptId: unknown;
  try {
    ({ attemptId } = (await request.json()) as { attemptId?: unknown });
  } catch {
    return NextResponse.json({ success: false, code: "INVALID_INPUT" }, { status: 400 });
  }
  if (typeof attemptId !== "string" || attemptId.length === 0) {
    return NextResponse.json({ success: false, code: "INVALID_INPUT" }, { status: 400 });
  }
  try {
    const result = await AssessmentService.submitTestAttempt(attemptId);
    // RESIL-MOCK R2: signed out → 401 · signed in as another account → 404 · the session could not be checked → 503
    // (the player keeps the answers and says which); everything else as before
    const status = result.code === "AUTH_REQUIRED" ? 401 : result.code === "ATTEMPT_NOT_FOUND" ? 404 : result.code === "SESSION_UNAVAILABLE" ? 503 : 200;
    return NextResponse.json(result, { status });
  } catch (err: unknown) {
    console.error("[submit-attempt] submit failed:", err instanceof Error ? err.name : "unknown");
    return NextResponse.json({ success: false, code: "SUBMIT_FAILED" }, { status: 500 });
  }
}
