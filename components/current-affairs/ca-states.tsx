import Link from "next/link";
import { dayLabel, weekdayOf } from "@/lib/current-affairs/student-view";
import { CA_HUB_PATH, caMonthPath } from "@/lib/current-affairs/student-seo";

/**
 * CA-8.3: the two separate states of the owner mockup — "nothing published for this date" (a fact) and "couldn't load"
 * (a failed read, never shown as "nothing published"). The empty heading keeps the wording CA-ROUTES C-2 checks
 * ("Nothing published for …").
 */
export function CaEmptyState({ date, page = false }: { date: string; page?: boolean }) {
  return (
    <div className={`cas-state${page ? " cas-state--page" : ""}`} data-ca-state="empty" role="status">
      <h2 className="cas-state__h">Nothing published for {dayLabel(date)}</h2>
      <p className="cas-state__p">{weekdayOf(date)}: try another date, or read this month&apos;s stories.</p>
      <div className="cas-actions">
        <Link href={caMonthPath(date.slice(0, 7))} className="cas-btn">
          This month
        </Link>
      </div>
    </div>
  );
}

export function CaErrorState({ retryHref, page = false }: { retryHref: string; page?: boolean }) {
  return (
    <div className={`cas-state${page ? " cas-state--page" : ""}`} data-ca-state="error" role="alert">
      <h2 className="cas-state__h">Couldn&apos;t load stories</h2>
      <p className="cas-state__p">Check your connection and try again.</p>
      <div className="cas-actions">
        <a href={retryHref} className="cas-btn cas-btn--p">
          Retry
        </a>
        {page && (
          <Link href={CA_HUB_PATH} className="cas-btn">
            Current Affairs home
          </Link>
        )}
      </div>
    </div>
  );
}
