/**
 * CA-8.2 — one row of Current Affairs › Review (DRAFT / IN_REVIEW stories, newest first). Read-only data: no answer,
 * no secret, no person's details (only whether a person or the feed wrote it).
 */
import type { CurrentAffairsCategory, CurrentAffairsImportanceTier, CurrentAffairsSourceTier } from "@/types/current-affairs";
import type { SimilarStory } from "@/lib/current-affairs/review-rules";

export type CaReviewQueueItem = {
  articleId: string;
  versionId: string;
  versionNumber: number;
  /** the article's stage: DRAFT or IN_REVIEW */
  status: "DRAFT" | "IN_REVIEW";
  headline: string;
  category: CurrentAffairsCategory;
  importanceTier: CurrentAffairsImportanceTier;
  /** the stored date: for a machine draft this is the FEED date, never a confirmed event date */
  newsDate: string;
  createdAt: string;
  /** written by the scheduled feed sync (no author) */
  isMachine: boolean;
  /** the feed's name, from the source citation "Feed: …" (machine drafts) */
  feedName: string | null;
  sourceTiers: CurrentAffairsSourceTier[];
  /** the best tier among the sources (1 = official), 0 when there is none */
  bestTier: number;
  tier4Only: boolean;
  similar: SimilarStory | null;
  /** an earlier "request changes" note, if any */
  feedback: string | null;
};
