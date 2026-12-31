import { guardAdminRoute, toRouteErrorResponse } from "@/lib/auth/require-admin";
import { NextRequest, NextResponse } from "next/server";
import { CaMcqService } from "@/services/ca-mcq.service";

/**
 * CA-8.4 — ask Workers AI for ONE question draft for this story. Owner-only switch CA_AI_DRAFT_ENABLED (default OFF),
 * hard daily cap, story text only; the answer is untrusted (schema + sanitizing) and is NOT saved here — the reviewer
 * edits it and saves it through POST ../mcq (then it waits for a human in the question review queue).
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await guardAdminRoute({ permission: "current_affairs.edit" });
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const r = await CaMcqService.draftWithAi(id);
    return NextResponse.json(r.success ? r : { success: false, error: { code: r.code, message: r.error } }, { status: r.success ? 200 : 400 });
  } catch (e) {
    return toRouteErrorResponse("admin/current-affairs/articles/[id]/mcq/draft POST", e);
  }
}
