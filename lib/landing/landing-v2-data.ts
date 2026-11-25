import "server-only";
import { isPaymentsEnabled } from "@/config/payments";
import { loadLandingNumbers } from "@/lib/landing/landing-page-data";
import { loadSampleQuestions, loadServableQuestionCount } from "@/lib/landing/public-stats.server";
import { loadGallery } from "@/lib/media/site-media";
import type { LandingV2Data } from "@/components/landing-v1/landing-page";

/**
 * LANDING-2 §2: the data-driven parts of "/" and "/hi", read in parallel; every reader is bounded, cached and NEVER
 * rejects (a failure → null / [] → that item is hidden, never a guessed number):
 *   exam          the first live exam's lessons / full mocks / published guide pages (PUBLIC reads, landing-page-data)
 *   questionCount the exact servable practice-question count (the owner's D2 exception: public-stats.server only)
 *   samples       the owner-curated sample questions that pass every rule (D3, public-stats.server only)
 *   gallery       real library photos from site_gallery (PUBLIC read; alt text required) — none → text-only
 */
export async function loadLandingV2Data(liveExamSlugs: readonly string[]): Promise<LandingV2Data> {
  const [exam, questionCount, samples, gallery] = await Promise.all([
    loadLandingNumbers(liveExamSlugs[0] ?? null),
    loadServableQuestionCount(),
    loadSampleQuestions(),
    loadGallery().catch(() => []),
  ]);
  return {
    exam,
    questionCount,
    samples: samples.map((q) => ({ ...q, explanation: plainExplanation(q.explanation) })),
    gallery,
    paymentsOn: isPaymentsEnabled(),
  };
}

/** the explanation is stored as Markdown; the landing shows it as plain text (bold / code / heading marks dropped; single * and _ are kept — they may be maths) */
export function plainExplanation(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
