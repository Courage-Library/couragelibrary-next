import { AssessmentService } from "@/services/assessment.service";
import { NextResponse, type NextRequest } from "next/server";

/**
 * RESIL-MOCK — GET /api/assessment/attempt-state?attemptId=<id>[&answers=1]
 * The student's own attempt as the SERVER sees it: status, time left by the server clock (R5: the countdown re-syncs to
 * it), the save window; with answers=1 the stored answers and every question's number (R1: re-send what the server
 * holds differently before a submit; R7: name exactly the answers that were not received).
 * 200 { success: true, ... } · 400 INVALID_INPUT · 401 AUTH_REQUIRED · 404 ATTEMPT_NOT_FOUND (not this account's) ·
 * 503 STATE_UNAVAILABLE. Fixed codes only, never error text; never cached.
 */
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const attemptId = request.nextUrl.searchParams.get("attemptId");
  if (!attemptId || attemptId.length > 64 || !/^[0-9a-zA-Z-]+$/.test(attemptId)) {
    return NextResponse.json({ success: false, code: "INVALID_INPUT" }, { status: 400, headers: NO_STORE });
  }
  try {
    const state = await AssessmentService.getAttemptState(attemptId, { answers: request.nextUrl.searchParams.get("answers") === "1" });
    if (state.ok) {
      const body = { success: true, status: state.status, remainingMs: state.remainingMs, saveWindowMs: state.saveWindowMs, ...(state.answers ? { answers: state.answers, orders: state.orders } : {}) };
      return NextResponse.json(body, { headers: NO_STORE });
    }
    if (state.code === "auth") return NextResponse.json({ success: false, code: "AUTH_REQUIRED" }, { status: 401, headers: NO_STORE });
    if (state.code === "not_found") return NextResponse.json({ success: false, code: "ATTEMPT_NOT_FOUND" }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ success: false, code: "STATE_UNAVAILABLE" }, { status: 503, headers: NO_STORE });
  } catch {
    return NextResponse.json({ success: false, code: "STATE_UNAVAILABLE" }, { status: 503, headers: NO_STORE });
  }
}
