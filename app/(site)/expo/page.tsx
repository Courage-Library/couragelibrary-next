import "../../(landing)/landing.css";
import "./expo.css";
import { unstable_cache } from "next/cache";
import { constructMetadata } from "@/lib/seo/metadata";
import { EXPO_COPY } from "@/content/expo/copy";
import { LANDING_EN } from "@/content/landing-page/en";
import { loadSampleQuestions } from "@/lib/landing/public-stats.server";
import { plainExplanation } from "@/lib/landing/landing-v2-data";
import { AssessmentService } from "@/services/assessment.service";
import { EXPO_SHARE_URL, expoChallengeHref, expoChallengeMockId, expoFeedbackMode, sanitizeExpoRef } from "@/lib/expo/config";
import { expoFeedbackFormReady } from "@/lib/expo/feedback";
import { ExpoStory, type ExpoLeaderRow } from "@/components/expo/expo-story";

/**
 * EXPO-1 /expo — the AI NEXUS 2026 "Courage Story" (QR codes: /expo?ref=ainexus). UI only: no DB write, no cookie, no
 * analytics (FEEDBACK-1 adds the scene 8 form + its server action, behind EXPO_FEEDBACK_ENABLED). noindex (metadata + the SEO-1 X-Robots-Tag list); linked from no nav or footer. Every read is bounded and
 * never throws — a failed read hides that item, the story always renders.
 */
export const metadata = constructMetadata({ title: EXPO_COPY.title, description: EXPO_COPY.description, noIndex: true });

const LEADERBOARD_TIMEOUT_MS = 3000;

async function leaderboardTop(mockId: string): Promise<ExpoLeaderRow[]> {
  const data = await AssessmentService.getTestLeaderboard(mockId, null, null);
  if (!data || data.view.state !== "ranked") return [];
  return data.view.entries.slice(0, 3).map((e) => ({ rank: e.rank, name: e.displayName, score: e.score, maxScore: e.maxScore }));
}

const cachedTop = (mockId: string) => unstable_cache(() => leaderboardTop(mockId), ["expo-challenge-leaderboard", "v1", mockId], { revalidate: 60 })();

function bounded<T>(work: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), LEADERBOARD_TIMEOUT_MS);
  });
  return Promise.race([work.catch(() => fallback), timeout]).finally(() => clearTimeout(timer));
}

export default async function ExpoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const refCode = sanitizeExpoRef((await searchParams).ref);
  const mockId = expoChallengeMockId();
  const [samples, leaderboard] = await Promise.all([loadSampleQuestions(), mockId ? bounded(cachedTop(mockId), []) : Promise.resolve([])]);
  const shareText = `${EXPO_COPY.s8.shareText} ${EXPO_SHARE_URL}`;
  return (
    <ExpoStory
      samples={samples.map((q) => ({ ...q, explanation: plainExplanation(q.explanation) }))}
      tryCopy={LANDING_EN.tryQ}
      challengeHref={expoChallengeHref(mockId)}
      leaderboard={leaderboard}
      leaderboardHref={mockId ? `/mock-tests/${mockId}/leaderboard` : null}
      feedback={expoFeedbackMode(process.env, expoFeedbackFormReady(process.env))}
      refCode={refCode}
      shareHref={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
    />
  );
}
