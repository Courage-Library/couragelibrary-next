import Link from "next/link";
import { addMonths, monthGrid, monthLabel, pillLabel } from "@/lib/current-affairs/student-view";
import { caMonthPath } from "@/lib/current-affairs/student-seo";

/**
 * CA-8.3: the date pill with its month calendar (owner mockup). A details / summary popover — no script. Dots = days with
 * at least one published story; days after today (India time) are shown but never links; every other day links to
 * dayHref(day). The arrows open the previous / next month's page (never a future month). When the days could not be
 * read (daysOk false) there are no dots and the footer says so — never a guessed dot.
 */
export function CaCalendar({
  selected,
  today,
  publishedDays,
  daysOk,
  dayHref,
  align = "right",
}: {
  selected: string;
  today: string;
  publishedDays: ReadonlySet<string>;
  daysOk: boolean;
  dayHref: (day: string) => string;
  /** where the popover opens from: the pill's right edge (default) or its left edge (a pill at the start of a line) */
  align?: "left" | "right";
}) {
  const month = selected.slice(0, 7);
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);
  const nextOk = next <= today.slice(0, 7);
  const weeks = monthGrid(month, daysOk ? publishedDays : new Set(), today, selected);
  return (
    <details className={align === "left" ? "cas-cal cas-cal--left" : "cas-cal"} data-ca-calendar="">
      <summary aria-label={`Choose a date, showing ${pillLabel(selected, today)}`}>
        <span aria-hidden="true">▦</span> {pillLabel(selected, today)} <span aria-hidden="true">▾</span>
      </summary>
      <div className="cas-cal__pop">
        <div className="cas-cal__m">
          <Link href={caMonthPath(prev)} className="cas-cal__nav" aria-label={`${monthLabel(prev)} (month page)`}>
            ‹
          </Link>
          <span>{monthLabel(month)}</span>
          {nextOk ? (
            <Link href={caMonthPath(next)} className="cas-cal__nav" aria-label={`${monthLabel(next)} (month page)`}>
              ›
            </Link>
          ) : (
            <span className="cas-cal__nav" aria-disabled="true" aria-hidden="true">
              ›
            </span>
          )}
        </div>
        <div className="cas-cal__g">
          {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
            <span key={d} className="cas-cal__wd" aria-hidden="true">
              {d}
            </span>
          ))}
          {weeks.flat().map((c, i) => {
            if (c.kind === "blank") return <span key={`b${i}`} aria-hidden="true" />;
            const cls = `cas-cal__d cas-cal__d--${c.state}${c.selected ? " cas-cal__d--sel" : ""}`;
            if (c.state === "future")
              return (
                <span key={c.day} className={cls} aria-disabled="true" data-ca-day={c.day} data-ca-day-state="future">
                  {c.n}
                </span>
              );
            return (
              <Link
                key={c.day}
                href={dayHref(c.day)}
                className={cls}
                aria-current={c.selected ? "date" : undefined}
                aria-label={`${c.n} ${monthLabel(month)}${c.state === "has" ? ", stories published" : ""}`}
                data-ca-day={c.day}
                data-ca-day-state={c.state}
              >
                {c.n}
              </Link>
            );
          })}
        </div>
        <p className="cas-cal__ft">{daysOk ? "● = stories published that day · India time" : "Couldn't load which days have stories."}</p>
      </div>
    </details>
  );
}
