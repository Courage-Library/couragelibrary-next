import "./expo.css";
import { constructMetadata } from "@/lib/seo/metadata";
import { EXPO_COPY } from "@/content/expo/copy";
import { EXPO_EXAM_CHIPS } from "@/content/expo/roles";
import { FEATURED } from "@/content/featured";
import { loadNavLive } from "@/lib/nav/live-categories";
import { loadHindiAvailability } from "@/lib/landing/hindi-content";
import { hindiClaimLive } from "@/lib/landing/hindi-claim";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { AssessmentService } from "@/services/assessment.service";
import { EXPO_SHARE_URL, expoChallengeHref, expoChallengeMockId, expoFeedbackMode, isExpoKiosk, sanitizeExpoRef } from "@/lib/expo/config";
import { expoFeedbackFormReady } from "@/lib/expo/feedback";
import { ExpoStory, type ExpoFacts } from "@/components/expo/expo-story";

/**
 * EXPO-2 /expo — the AI NEXUS 2026 story (docs/design/EXPO_V2_SPEC.md). Own route group: no site header or footer.
 * noindex (metadata + the SEO-1 X-Robots-Tag list), X-Frame-Options DENY (next.config, every route), no third-party
 * script, no analytics, no cookie read here (the FEEDBACK-1 action alone sets its cookies). Every fact the story states
 * is read here, bounded, and never throws: a failed read shows the more modest label ("Coming soon", "on the way",
 * no challenge length) — never a bigger claim.
 */
export const metadata = constructMetadata({ title: EXPO_COPY.title, description: EXPO_COPY.description, noIndex: true });

const READ_TIMEOUT_MS = 1500;

function bounded<T>(work: Promise<T>, fallback: T, ms = READ_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([work.catch(() => fallback), timeout]).finally(() => clearTimeout(timer));
}

async function challengeLength(mockId: string): Promise<ExpoFacts["challenge"]> {
  const d = await AssessmentService.getMockTestInstructions(mockId);
  if (!d || !(d.test.totalQuestions > 0) || !(d.test.durationMinutes > 0)) return null;
  return { questions: d.test.totalQuestions, minutes: d.test.durationMinutes, free: d.test.isFree === true };
}

function shortDate(iso: string | null): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return null;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export default async function ExpoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const refCode = sanitizeExpoRef(sp.ref);
  const kiosk = isExpoKiosk(sp.mode);
  const mockId = expoChallengeMockId();
  const [live, hindi, challenge] = await Promise.all([
    loadNavLive(),
    bounded(loadHindiAvailability(), null),
    mockId ? bounded(challengeLength(mockId), null, 3000) : Promise.resolve(null),
  ]);
  const cglLive = !!live && live.liveExamSlugs.includes("ssc-cgl");
  const facts: ExpoFacts = {
    hindiLive: hindiClaimLive(hindi),
    exams: EXPO_EXAM_CHIPS.map((c) => ({ label: c.label, live: c.slug === "ssc-cgl" && cglLive })),
    cglLive,
    memoryLockLive: isMemoryLockEnabled(),
    featured: FEATURED.map((f) => ({ outlet: f.outlet, date: shortDate(f.date) })),
    challenge,
  };
  return (
    <ExpoStory
      facts={facts}
      kiosk={kiosk}
      challengeHref={mockId ? expoChallengeHref(mockId) : null}
      feedback={expoFeedbackMode(process.env, expoFeedbackFormReady(process.env))}
      refCode={refCode}
      shareHref={`https://wa.me/?text=${encodeURIComponent(`${EXPO_COPY.s10.shareText} ${EXPO_SHARE_URL}`)}`}
    />
  );
}
