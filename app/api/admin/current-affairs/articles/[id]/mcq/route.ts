import { guardAdminRoute, toRouteErrorResponse } from "@/lib/auth/require-admin";
import { NextRequest, NextResponse } from "next/server";
import { CaMcqService } from "@/services/ca-mcq.service";

/**
 * CA-8.4 — the story's Daily 10Q question. GET = what the review drawer shows (story rules, the story's own exams and
 * topics, whether AI drafts are on); POST = save ONE draft question in the question bank and link it (the service checks
 * current_affairs.edit + questions.add again, and every story rule). Nothing here approves or publishes.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await guardAdminRoute({ permission: "current_affairs.edit" });
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const r = await CaMcqService.context(id);
    return NextResponse.json(r.success ? r : { success: false, error: { code: r.code, message: r.error } }, { status: r.success ? 200 : 400 });
  } catch (e) {
    return toRouteErrorResponse("admin/current-affairs/articles/[id]/mcq GET", e);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await guardAdminRoute({ permission: "current_affairs.edit" });
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const body = await req.json().catch(() => null);
    const r = await CaMcqService.save(id, { draft: body?.draft, examId: body?.examId, topicId: body?.topicId, aiDrafted: body?.aiDrafted });
    return NextResponse.json(r.success ? r : { success: false, error: { code: r.code, message: r.error } }, { status: r.success ? 200 : 400 });
  } catch (e) {
    return toRouteErrorResponse("admin/current-affairs/articles/[id]/mcq POST", e);
  }
}
