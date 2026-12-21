"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { LEARN_ACTION_TEXT, LEARN_STATUS_TEXT, plural, practiceShortLabel, searchLessons, topicLine, type LearnLesson, type LearnSubject, type LearnTopic } from "@/lib/learning/learn-index";
import type { LessonStatus } from "@/lib/learning/course-view";

/**
 * LEARN-CANONICAL L2 (decision 118): the Learn tab's list — subject pills, topic cards, lesson rows and the simple search
 * over the lessons already loaded (no new search system). Status is words + colour (never colour alone); every lesson
 * is free, so there is no lock and no Pro tag here. 48 px targets.
 */
const STATUS_TONE: Record<LessonStatus, BadgeTone> = { COMPLETED: "success", READING: "primary", NOT_STARTED: "neutral" };

function StatusBadge({ status }: { status: LessonStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} data-learn-status={status}>
      {LEARN_STATUS_TEXT[status]}
    </Badge>
  );
}

function LessonRow({ lesson, showTopic = false }: { lesson: LearnLesson; showTopic?: boolean }) {
  return (
    <li className="border-b border-line last:border-b-0">
      <Link href={lesson.href} className="focus-ring flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-ink-50" data-learn-lesson="">
        {/* the tags sit under the title (a phone never squeezes the title to one word per line) */}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-body font-medium text-fg">{lesson.title}</span>
          {(showTopic || lesson.minutes !== null) && (
            <span className="text-body-sm text-fg-secondary">
              {[showTopic ? lesson.topic : null, lesson.minutes !== null ? `${lesson.minutes} min` : null].filter(Boolean).join(" · ")}
            </span>
          )}
          {(lesson.countsFor.length > 0 || lesson.hindiSoon) && (
            <span className="flex flex-wrap gap-2">
              {lesson.countsFor.length > 0 && (
                <Badge tone="neutral" data-learn-counts-for="">
                  Counts for: {lesson.countsFor.join(", ")}
                </Badge>
              )}
              {lesson.hindiSoon && (
                <Badge tone="neutral" data-learn-hindi-soon="">
                  Hindi coming soon
                </Badge>
              )}
            </span>
          )}
        </span>
        <StatusBadge status={lesson.status} />
        <span className="hidden w-20 text-right text-body-sm font-semibold text-primary-700 sm:inline" aria-hidden="true">
          {LEARN_ACTION_TEXT[lesson.status]}
        </span>
      </Link>
    </li>
  );
}

function TopicCard({ topic }: { topic: LearnTopic }) {
  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface" data-learn-topic="" aria-label={topic.title}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h3 className="text-body-lg font-semibold text-fg">{topic.title}</h3>
        <span className="text-body-sm text-fg-secondary">{topicLine(topic)}</span>
      </header>
      <ul>
        {topic.lessons.map((l) => (
          <LessonRow key={l.id} lesson={l} />
        ))}
      </ul>
    </section>
  );
}

function ComingSoonCard({ topics }: { topics: LearnTopic[] }) {
  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface" data-learn-coming-soon="" aria-label="Lessons coming soon">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h3 className="text-body-lg font-semibold text-fg">Lessons coming soon</h3>
        <span className="text-body-sm text-fg-secondary">{plural(topics.length, "topic")}</span>
      </header>
      <ul>
        {topics.map((t) => (
          <li key={t.key} className="flex min-h-12 items-center gap-3 border-b border-line px-4 py-2 last:border-b-0" data-learn-soon-topic="">
            <span className="min-w-0 flex-1 text-body text-fg-secondary">{t.title}</span>
            <Badge tone="neutral" className="shrink-0">
              Lesson coming soon
            </Badge>
            {t.practice && (
              <Link href={t.practice.href} className="focus-ring inline-flex min-h-12 shrink-0 items-center rounded-control px-2 text-body-sm font-semibold text-primary-700 hover:bg-ink-50" data-learn-practice="">
                {practiceShortLabel(t.practice.count)}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LearnIndexClient({ subjects, allLessonsHref, initialQuery = "" }: { subjects: LearnSubject[]; allLessonsHref: string | null; initialQuery?: string }) {
  const [active, setActive] = useState(subjects.find((s) => s.lessons > 0)?.slug ?? subjects[0]?.slug ?? "");
  const [q, setQ] = useState(initialQuery);
  const hits = useMemo(() => searchLessons(subjects, q), [subjects, q]);
  const subject = subjects.find((s) => s.slug === active) ?? subjects[0];
  const searching = q.trim().length > 0;
  const ready = subject ? subject.topics.filter((t) => t.state === "READY") : [];
  const soon = subject ? subject.topics.filter((t) => t.state === "COMING_SOON") : [];

  return (
    <div className="flex flex-col gap-4" data-learn-list="">
      <label className="relative block">
        <span className="sr-only">Search lessons</span>
        <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-fg-secondary" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search lessons"
          className="focus-ring min-h-12 w-full rounded-control border border-line bg-surface py-2 pl-10 pr-4 text-body text-fg placeholder:text-fg-secondary"
          data-learn-search=""
        />
      </label>

      {searching ? (
        <section aria-live="polite" className="flex flex-col gap-3" data-learn-results="">
          <p className="text-body-sm text-fg-secondary">{hits.length ? plural(hits.length, "lesson") : "No lesson matches that yet."}</p>
          {hits.length > 0 && (
            <ul className="overflow-hidden rounded-card border border-line bg-surface">
              {hits.map((l) => (
                <LessonRow key={l.id} lesson={l} showTopic />
              ))}
            </ul>
          )}
          {allLessonsHref && (
            <Link href={`${allLessonsHref}&${new URLSearchParams({ q: q.trim() })}`} className="focus-ring inline-flex min-h-12 items-center self-start rounded-control text-body-sm font-semibold text-primary-700" data-learn-search-all="">
              Search all exams
            </Link>
          )}
        </section>
      ) : (
        <>
          {subjects.length > 1 && (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Subjects">
              {subjects.map((s) => (
                <button
                  key={s.slug}
                  type="button"
                  aria-pressed={s.slug === subject?.slug}
                  onClick={() => setActive(s.slug)}
                  className="focus-ring inline-flex min-h-12 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-surface px-4 text-body-sm text-fg-secondary aria-pressed:border-transparent aria-pressed:bg-primary-50 aria-pressed:font-semibold aria-pressed:text-primary-800"
                  data-learn-subject={s.slug}
                >
                  {s.title}
                  <span className="font-normal">{plural(s.lessons, "lesson")}</span>
                </button>
              ))}
            </div>
          )}
          {subject && (
            <div className="flex flex-col gap-3" data-learn-subject-panel={subject.slug}>
              {subject.topics.length > ready.length && (
                <p className="text-body-sm text-fg-secondary">
                  {subject.title}: {subject.readyTopics} of {plural(subject.topics.length, "topic")} ready
                </p>
              )}
              {ready.map((t) => (
                <TopicCard key={t.key} topic={t} />
              ))}
              {soon.length > 0 && <ComingSoonCard topics={soon} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}
