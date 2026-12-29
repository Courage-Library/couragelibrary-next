import React, { cache } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { Container } from '@/components/ui/legacy/container';
import { JsonLd } from '@/components/seo/json-ld';
import { CaCalendar } from '@/components/current-affairs/ca-calendar';
import { CaDayBrowser } from '@/components/current-affairs/ca-day-browser';
import { CaEmptyState, CaErrorState } from '@/components/current-affairs/ca-states';
import '@/components/current-affairs/ca-student.css';
import { CurrentAffairsStudentService } from '@/services/current-affairs-student.service';
import { dailyQuizShape } from '@/lib/current-affairs/daily-quiz';
import { constructMetadata } from '@/lib/seo/metadata';
import { addDays, dayLabel, istToday, isDay, monthLabel, shortDayLabel } from '@/lib/current-affairs/student-view';
import { caBreadcrumbJsonLd, caDayPath, caMonthPath, dayCrumbs, dayMeta, storyItemListJsonLd, CA_HUB_PATH } from '@/lib/current-affairs/student-seo';

/**
 * CA-8.3 day page (owner mockup "Day page"): the day's published stories with category chips + search, the Daily 10Q
 * banner only when that day's quiz is PUBLISHED, the date pill + calendar, previous / next day and the month page.
 * "Nothing published" and "Couldn't load" are separate states; both are noindex (dayMeta). Malformed date → 404.
 */
export const revalidate = 60;

interface DateFeedPageProps {
  params: Promise<{ date: string }>;
}

const readDay = cache((date: string) => CurrentAffairsStudentService.readDay(date));
const readDays = cache((month: string) => CurrentAffairsStudentService.readPublishedDays(month));

export async function generateMetadata({ params }: DateFeedPageProps): Promise<Metadata> {
  const { date } = await params;
  if (!isDay(date)) return constructMetadata(dayMeta(date, 0, 'invalid'));
  const day = await readDay(date);
  return constructMetadata(dayMeta(date, day.stories.length, day.state));
}

export default async function CurrentAffairsDateFeedPage({ params }: DateFeedPageProps) {
  const { date } = await params;
  if (!isDay(date)) notFound();

  const today = istToday();
  const [day, days] = await Promise.all([readDay(date), readDays(date.slice(0, 7))]);
  const quizShape = day.quizMockId ? await dailyQuizShape(day.quizMockId) : null;
  const prev = addDays(date, -1);
  const next = addDays(date, 1);
  const month = date.slice(0, 7);
  const itemList = day.state === 'ok' ? storyItemListJsonLd(`Current Affairs ${dayLabel(date)}`, day.stories) : null;
  const count = day.stories.length;

  return (
    <div className="cas-page" data-ca-page="day" data-ca-state={day.state}>
      <JsonLd data={caBreadcrumbJsonLd(dayCrumbs(date))} />
      {itemList && <JsonLd data={itemList} />}
      <Container className="max-w-5xl">
        <nav aria-label="Breadcrumb">
          <ol className="cas-crumbs">
            <li>
              <Link href="/">Home</Link>
            </li>
            <li>
              <Link href={CA_HUB_PATH}>Current Affairs</Link>
            </li>
            <li aria-current="page">{dayLabel(date)}</li>
          </ol>
        </nav>
        <div className="cas-panel">
          <div className="cas-dayhead">
            <div>
              <h1 className="cas-h1">Current Affairs · {dayLabel(date)}</h1>
              <p className="cas-sub">
                {day.state === 'ok' ? `${count} verified ${count === 1 ? 'story' : 'stories'}` : day.state === 'error' ? 'Stories could not be loaded' : 'No stories published'}
              </p>
            </div>
            <CaCalendar selected={date} today={today} publishedDays={days.days} daysOk={days.ok} dayHref={caDayPath} />
          </div>

          {day.state === 'ok' && day.quizMockId && (
            <div className="cas-quiz" data-ca-quiz="">
              <span aria-hidden="true" style={{ fontSize: 24 }}>
                ?
              </span>
              <div className="cas-quiz__t">
                <span className="cas-quiz__h">{quizShape ? `Daily ${quizShape.totalQuestions}-question quiz` : 'Daily quiz'}</span>
                <span className="cas-quiz__s">
                  Built from this day&apos;s verified stories{quizShape ? ` · about ${quizShape.durationMinutes} minutes` : ''}
                </span>
              </div>
              <Link href={`/mock-tests/${day.quizMockId}`} className="cas-btn cas-btn--p">
                Start quiz
              </Link>
            </div>
          )}

          <div style={{ marginTop: 14 }}>
            {day.state === 'ok' && <CaDayBrowser stories={day.stories} />}
            {day.state === 'empty' && <CaEmptyState date={date} page />}
            {day.state === 'error' && <CaErrorState retryHref={caDayPath(date)} page />}
          </div>

          <nav className="cas-pager" aria-label="Other days">
            <Link href={caDayPath(prev)} className="cas-btn" rel="prev">
              ← {shortDayLabel(prev)}
            </Link>
            {next <= today && (
              <Link href={caDayPath(next)} className="cas-btn" rel="next">
                {shortDayLabel(next)} →
              </Link>
            )}
            <Link href={caMonthPath(month)} className="cas-btn">
              {monthLabel(month)} month page
            </Link>
          </nav>
        </div>
      </Container>
    </div>
  );
}
