import Link from "next/link";
import type { Metadata } from "next";
import { Container } from "@/components/ui/layout";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LearnIndexClient } from "@/components/learning/learn-index-client";
import { constructMetadata } from "@/lib/seo/metadata";
import { LEARN_ALL, loadLearnIndex } from "@/services/learning/learn-index.service";

/**
 * LEARN-CANONICAL L2 (decision 118) — the Learn tab: one place for every lesson, exam → subject → topic → lesson.
 * Only what exists: the master lessons, the student's own reading progress and "Lesson coming soon" where a topic has
 * no lesson yet. Every lesson is free (no lock, no Pro tag). English UI (R9); one solid primary per screen.
 */
export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ exam?: string | string[]; q?: string | string[] }>;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export const metadata: Metadata = constructMetadata({
  title: "Learn — free lessons for every exam topic",
  description: "Short lessons for the topics in your exam, organised by subject and topic. Free for everyone.",
  canonicalUrl: "/learn",
});

export default async function LearnPage({ searchParams }: Props) {
  const sp = await searchParams;
  const view = await loadLearnIndex(first(sp.exam));
  const query = (first(sp.q) || "").slice(0, 80);
  const all = `/learn?${new URLSearchParams({ exam: LEARN_ALL })}`;
  const examHref = (slug: string) => `/learn?${new URLSearchParams({ exam: slug })}`;

  return (
    <Container className="flex flex-col gap-5 py-8 lg:py-12" data-learn-index="" data-learn-mode={view.mode}>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-h1 font-bold text-fg">Learn</h1>
          {view.exams.length >= 2 && (
            <nav aria-label="Your exams" className="flex flex-wrap gap-2" data-learn-exams="">
              {view.exams.map((e) => (
                <Link
                  key={e.slug}
                  href={examHref(e.slug)}
                  aria-current={view.exam?.slug === e.slug ? "page" : undefined}
                  className="focus-ring inline-flex min-h-12 items-center rounded-full border border-line bg-surface px-4 text-body-sm font-semibold text-fg-secondary aria-[current=page]:border-transparent aria-[current=page]:bg-primary-50 aria-[current=page]:text-primary-800"
                >
                  {e.title}
                </Link>
              ))}
            </nav>
          )}
        </div>
        <p className="text-body-lg text-fg-secondary">
          {view.exam ? `Short lessons for the topics in ${view.exam.title}. Free for everyone.` : "Short lessons for every topic, by subject. Free for everyone."}
        </p>
      </header>

      {view.mode === "ALL" && view.chooseExamHref && (
        <section className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4" data-learn-choose-exam="">
          <h2 className="text-body-lg font-semibold text-fg">Pick your exam to see its lessons in order</h2>
          <p className="text-body text-fg-secondary">Until then, here are all lessons by subject.</p>
          <ButtonLink href={view.chooseExamHref} variant="primary" size="lg" className="mt-1 min-h-12 self-start">
            Choose exam
          </ButtonLink>
        </section>
      )}

      {view.mode === "ALL" && !view.chooseExamHref && view.exams[0] && (
        <Link href={examHref(view.exams[0].slug)} className="focus-ring inline-flex min-h-12 items-center self-start rounded-control text-body-sm font-semibold text-primary-700" data-learn-back-to-exam="">
          ← {view.exams[0].title} lessons
        </Link>
      )}

      {view.mode === "PARTIAL" && view.exam && (
        <section className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4" data-learn-partial="">
          <h2 className="text-body-lg font-semibold text-fg">{view.exam.title} lessons are being written</h2>
          <p className="text-body text-fg-secondary">The full course opens soon. Lessons below already cover topics in {view.exam.title}.</p>
        </section>
      )}

      {view.continueLesson && (
        <section className="flex flex-wrap items-center gap-4 rounded-card border border-line bg-surface p-4" data-learn-continue="">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-body-sm text-fg-secondary">Continue reading</span>
            <span className="text-body-lg font-semibold text-fg">{view.continueLesson.title}</span>
            <span className="text-body-sm text-fg-secondary">
              {view.continueLesson.subject} · {view.continueLesson.topic}
            </span>
          </span>
          <ButtonLink href={view.continueLesson.href} variant={view.chooseExamHref ? "secondary" : "primary"} size="lg" className="min-h-12">
            Continue
          </ButtonLink>
        </section>
      )}

      {view.mode === "EMPTY" && view.exam ? (
        <EmptyState
          title={`No lessons for ${view.exam.title} yet`}
          description="Lessons for this exam are being written. Lessons for other exams may already cover some of its topics."
          action={
            <ButtonLink href={all} variant="secondary" size="lg" className="min-h-12">
              See all lessons
            </ButtonLink>
          }
        />
      ) : view.subjects.length === 0 ? (
        <EmptyState title="No lessons yet" description="The first lessons are being written." />
      ) : (
        <LearnIndexClient subjects={view.subjects} allLessonsHref={view.mode === "ALL" ? null : all} initialQuery={query} />
      )}
    </Container>
  );
}
