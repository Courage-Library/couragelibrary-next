import Link from "next/link";
import { categoryLabel, categoryTone, teaserOf } from "@/lib/current-affairs/student-view";
import { caStoryPath } from "@/lib/current-affairs/student-seo";

/** CA-8.3: one story row (headline, teaser, category tag) — the dashboard card and the day page. The whole row links to the story page. */
export type CaRowStory = { id: string; slug: string; category: string; headline: string; keyPoints: string[]; summaryMd: string; exams: string[] };

export function CaStoryRow({ story, showExams = false }: { story: CaRowStory; showExams?: boolean }) {
  const teaser = teaserOf(story.keyPoints, story.summaryMd);
  const exams = showExams && story.exams.length ? story.exams.slice(0, 3).join(", ") : "";
  return (
    <li className="cas-row" data-ca-story={story.slug} data-ca-category={story.category}>
      <Link href={caStoryPath(story.slug)} className="cas-row__a">
        <span className="cas-row__t">
          <span className="cas-row__h">{story.headline}</span>
          {(teaser || exams) && (
            <span className="cas-row__s">
              {teaser}
              {teaser && exams ? " · " : ""}
              {exams}
            </span>
          )}
        </span>
        <span className={`cas-tag cas-tag--${categoryTone(story.category)}`}>{categoryLabel(story.category)}</span>
      </Link>
    </li>
  );
}
