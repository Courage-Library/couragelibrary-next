import { guardAdminRoute, toRouteErrorResponse } from "@/lib/auth/require-admin";
import { NextRequest, NextResponse } from 'next/server';
import { CurrentAffairsDailyQuizService } from '@/services/current-affairs-daily-quiz.service';
import { istToday } from '@/lib/current-affairs/ca-question-freshness';

export async function POST(request: NextRequest) {
  try {
    const auth = await guardAdminRoute({ permission: "current_affairs.publish" });
    if (!auth.ok) return auth.response;

    const body = await request.json();
    // CA-8.4: the default day is today in IST (the quiz's own day), not the UTC date
    const date = body?.date || istToday();

    const result = await CurrentAffairsDailyQuizService.publishDailyQuiz(date, { userId: auth.userId, userEmail: auth.userEmail });
    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (e: any) {
    return toRouteErrorResponse("admin/current-affairs/quiz/publish POST", e);
  }
}
