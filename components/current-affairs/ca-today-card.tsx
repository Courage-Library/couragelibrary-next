import Link from "next/link";
import { CurrentAffairsStudentService } from "@/services/current-affairs-student.service";
import { istToday, isDay, caDayPath } from "@/lib/current-affairs/student-view";
import { CaCalendar } from "./ca-calendar";
import { CaStoryRow } from "./ca-story-row";
import { CaEmptyState, CaErrorState } from "./ca-states";

/**
 * CA-8.3 dashboard card "Today's Current Affairs" (owner mockup "Dashboard card"): the day's top published stories with
 * their category tag, the date pill + calendar (dots = days with published stories, future days disabled, India time),
 * the story count and whether that day's quiz is ready. A past day is chosen with ?ca=<YYYY-MM-DD> on the dashboard
 * (no script: the calendar's days are links). Server component: published content only, from our own database.
 * Hidden (renders nothing) until at least one story is published (owner 30 Dec: no "Nothing published" card while there
 * is nothing at all). The existence read runs only when the chosen day and its month have no published story; a failed
 * existence read also hides the card. Once stories exist, an empty day keeps its own empty state inside the card.
 */
export const CA_CARD_TOP = 4;

export function caCardHref(day: string, today: string): string {
  return day === today ? "/dashboard#ca-today" : `/dashboard?ca=${day}#ca-today`;
}

export async function CaTodayCard({ requested }: { requested?: string | null }) {
  const today = istToday();
  const date = isDay(requested) && requested <= today ? requested : today;
  const [day, days] = await Promise.all([CurrentAffairsStudentService.readDay(date), CurrentAffairsStudentService.readPublishedDays(date.slice(0, 7))]);
  const count = day.stories.length;
  if (count === 0 && days.days.size === 0) {
    const any = await CurrentAffairsStudentService.hasAnyPublished();
    if (any !== true) return null;
  }
  return (
    <section id="ca-today" className="cas-card" aria-labelledby="ca-today-h" data-ca-card={day.state}>
      <div className="cas-card__hd">
        <h2 id="ca-today-h" className="cas-card__title">
          Today&apos;s Current Affairs
        </h2>
        <CaCalendar selected={date} today={today} publishedDays={days.days} daysOk={days.ok} dayHref={(d) => caCardHref(d, today)} />
      </div>
      {day.state === "ok" && (
        <>
          <ul className="cas-list">
            {day.stories.slice(0, CA_CARD_TOP).map((s) => (
              <CaStoryRow key={s.id} story={s} />
            ))}
          </ul>
          <div className="cas-card__ft">
            <span data-ca-card-count={count}>
              {count} {count === 1 ? "story" : "stories"}
              {day.quizMockId ? " · Daily quiz ready" : ""}
            </span>
            <Link href={caDayPath(date)} className="cas-link">
              All stories →
            </Link>
          </div>
        </>
      )}
      {day.state === "empty" && <CaEmptyState date={date} />}
      {day.state === "error" && <CaErrorState retryHref={caCardHref(date, today)} />}
    </section>
  );
}
