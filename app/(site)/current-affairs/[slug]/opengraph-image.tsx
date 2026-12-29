import { ogCard, OG_CONTENT_TYPE, OG_SIZE } from "@/lib/og/og-card";
import { CurrentAffairsStudentService } from "@/services/current-affairs-student.service";
import { categoryLabel, dayLabel } from "@/lib/current-affairs/student-view";

/**
 * CA-8.3: the generated share card of one Current Affairs story (the brand card of lib/og/og-card.tsx with the story's
 * date, headline and category). Only a PUBLISHED story through its published-version pointer is read (the same read as
 * the page); a draft, an unknown slug or a failed read → the generic Current Affairs card, never a draft's headline.
 */
export const dynamic = "force-dynamic";
export const alt = "Courage Library current affairs story";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await CurrentAffairsStudentService.readStory(slug);
  if (res.state !== "ok") {
    return ogCard({ eyebrow: "Current Affairs", title: "Daily current affairs for government exams", subtitle: "Verified stories with key facts and sources." });
  }
  const s = res.story;
  return ogCard({ eyebrow: `Current Affairs · ${dayLabel(s.newsDate)}`, title: s.headline, subtitle: `${categoryLabel(s.category)} · Verified` });
}
