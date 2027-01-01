import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpen, CheckCircle2, ChevronLeft, ChevronRight, Clock, Coins, Focus, Lock, X } from "@/components/icons/server-lucide";
import { ButtonLink } from "@/components/ui/button";
import { AccessUnknownPanel } from "@/components/access/access-unknown";
import { headingAnchor, LessonBlocksRenderer } from "@/components/learning/lesson-blocks-renderer";
import { KatexMath } from "@/components/learning/katex-math";
import { LessonComplete } from "@/components/learning/lesson-complete";
import { FocusToggle, ReadingProgressBar, ReadingTracker } from "@/components/learning/lesson-reader-client";
import { focusModeScript } from "@/lib/learning/focus-mode";
import { LessonStatusIcon, STATUS_TEXT } from "@/components/learning/lesson-status";
import { TopicRail } from "@/components/student/topic-rail";
import l from "@/components/learning/lesson-reader.module.css";
import { constructMetadata } from "@/lib/seo/metadata";
import { generateBreadcrumbSchema } from "@/lib/seo/jsonld";
import { jsonLdText, learningResourceSchema, lessonAlternates, PAYWALL_SELECTOR } from "@/lib/learn/seo";
import { learnHref, segmentsToHierarchyPath } from "@/lib/learn/paths";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isPracticeEnabled } from "@/lib/practice/flag";
import { servableTopicCounts } from "@/lib/practice/server";
import { completedText, neighbours, practiceAction, type CourseLesson } from "@/lib/learning/course-structure";
import { lessonEndPracticeLabel } from "@/lib/learning/learn-index";
import { ExamCourseService, type CourseView } from "@/services/learning/course.service";
import { getSessionState } from "@/lib/auth/session-state";
import { getMasterLessonPage, loadMasterData } from "@/services/learning/master-lesson.service";
import { saveLessonProgressAction } from "@/app/(site)/articles/actions";
// ROUTE-HEADROOM-1 L2 (owner, 2 Jan 2027): the lesson islands get their server actions as props from here; each action
// still validates its input and checks the session / access itself (gate ROUTE-HEADROOM-1 RH-5)
import { answerQuickCheckAction, completeLessonAction, recordReadingAction } from "@/app/(site)/learn/actions";

/**
 * CA-6 master lesson page (design G) — /learn/<subject>/<topic>[/<subtopic>[/<concept>]] (EN, canonical, full text) and
 * /hi/learn/… (Hindi when published; otherwise English, noindex, canonical → EN). Server-rendered; the lesson data is
 * cached (tag "learn") and revalidated on publish; viewer state (Pro access, progress) per request. A Pro lesson shows
 * title + intro + outline (indexable) and a gated section without the body (paywalled-content markup). English UI (R9).
 * COURSE-UX-1 screen C: with ?course=<exam> (a LIVE course containing this lesson) — course outline (desktop rail /
 * phone sheet) and previous / next; always — reading progress bar, "On this page", reading minutes, EN / HI toggle
 * when Hindi is published, focus mode (R13), resume at the server-saved block, server-checked quick checks and a
 * completion the server decides (end + quick checks + time), then Practice (real count) and the next lesson.
 * UI-4 LEARN (owner D8–D15, 1 Jan 2027): the reader is restyled from a route-level CSS Module (lesson-reader.module.css,
 * every rule under the reader root; the shared block renderer is untouched) — flat article, long-form type, quiet blocks;
 * "Lesson x of y" (only inside a course topic with two or more lessons) and "updated <date>" in the meta line; the compact
 * EN · हिं switch; after completion "<Topic>: learned" when every lesson of the topic is read (known only inside a course)
 * — no coin unless the lesson-coin switch is on; then ONE primary "Practice N". Server-only: no new client code.
 */

/** "12 Dec 2026" in India time (the lesson's publish date). */
const IST_DATE = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const updatedText = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && Number.isFinite(d.getTime()) ? `updated ${IST_DATE.format(d)}` : null;
};


export async function masterLessonMetadata(segments: string[], language: "en" | "hi"): Promise<Metadata> {
  const path = segmentsToHierarchyPath(segments);
  const data = path ? await loadMasterData(path) : null;
  if (!path || !data) return constructMetadata({ title: "Lesson not found", noIndex: true });
  const alt = lessonAlternates({ enPath: learnHref(path), hiPath: learnHref(path, "hi"), language, hiPublished: Boolean(data.lesson?.hi), hasLesson: Boolean(data.lesson) });
  const version = data.lesson ? (language === "hi" && data.lesson.hi ? data.lesson.hi : data.lesson.en) : null;
  const title = version?.meta.seo?.meta_title || version?.meta.title || data.node.name;
  const description = version?.meta.seo?.meta_description || version?.meta.summary || `${data.node.name}: study notes${data.node.subjectName ? ` for ${data.node.subjectName}` : ""}.`;
  const base = constructMetadata({ title, description, canonicalUrl: alt.canonical, ogType: "article", publishedTime: data.lesson?.publishedAt || undefined, noIndex: alt.noIndex || Boolean(data.lesson?.isTestContent) });
  return { ...base, alternates: { ...base.alternates, ...(alt.languages ? { languages: alt.languages } : {}) } };
}

/** The course outline (desktop rail and phone sheet): subjects → lessons with their state; this lesson marked. */
function CourseOutline({ course, current }: { course: CourseView; current: string }) {
  return (
    <nav aria-label={`${course.exam.title} course outline`} className="flex flex-col gap-3" data-testid="course-outline">
      <div className="flex flex-col gap-1 px-2">
        <Link href={`/exams/${course.exam.slug}/course`} className="focus-ring inline-flex min-h-12 items-center text-body font-semibold text-fg hover:text-primary-700">
          {course.exam.title} course
        </Link>
        {course.signedIn && course.totals.lessons > 0 && (
          <p className="text-body-sm text-fg-secondary">
            {completedText(course.totals.completed, course.totals.lessons)}
          </p>
        )}
      </div>
      {course.subjects
        .filter((sub) => sub.totals.lessons > 0)
        .map((sub) => (
          <div key={sub.slug} className="flex flex-col gap-1">
            <p className="px-2 text-caption font-semibold uppercase tracking-wide text-fg-secondary">{sub.title}</p>
            {/* COURSE-POLISH-1: the topic name, the lessons under it (never an internal label alone) */}
            <ul className="flex flex-col gap-2">
              {sub.topics
                .filter((t) => t.lessons.length > 0)
                .map((t) => (
                  <li key={t.unitId}>
                    <p className="px-2 pt-1 text-body-sm font-semibold text-fg">{t.title}</p>
                    <ul className="flex flex-col">
                      {t.lessons.map((l) => (
                        <li key={l.documentId}>
                          <Link
                            href={l.href}
                            aria-current={l.documentId === current ? "page" : undefined}
                            className="focus-ring flex min-h-12 items-center gap-2 rounded-control px-2 pl-4 text-body-sm text-fg hover:bg-ink-50 aria-[current=page]:bg-primary-50 aria-[current=page]:font-semibold aria-[current=page]:text-primary-800"
                          >
                            <LessonStatusIcon status={l.status} locked={l.locked} />
                            <span className="flex-1">{l.name}</span>
                            <span className="sr-only">{l.accessUnknown ? "Couldn't check access" : l.locked ? "Pro lesson, locked" : STATUS_TEXT[l.status]}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
            </ul>
          </div>
        ))}
    </nav>
  );
}

function PrevLink({ lesson }: { lesson: CourseLesson | null }) {
  if (!lesson) return <span className="flex-1" />;
  return (
    <Link href={lesson.href} className="focus-ring flex min-h-12 min-w-0 flex-1 items-center gap-1 rounded-control px-2 py-1 text-fg hover:bg-ink-50" data-testid="lesson-prev">
      <ChevronLeft aria-hidden="true" className="size-5 shrink-0" />
      <span className="flex min-w-0 flex-col">
        <span className="text-caption text-fg-secondary">Previous</span>
        <span className="truncate text-body-sm font-semibold">{lesson.name}</span>
      </span>
    </Link>
  );
}

function NextLink({ lesson }: { lesson: CourseLesson | null }) {
  if (!lesson) return <span className="flex-1" />;
  return (
    <Link href={lesson.href} className="focus-ring flex min-h-12 min-w-0 flex-1 items-center justify-end gap-1 rounded-control px-2 py-1 text-right text-fg hover:bg-ink-50" data-testid="lesson-next">
      <span className="flex min-w-0 flex-col">
        <span className="text-caption text-fg-secondary">Next</span>
        <span className="truncate text-body-sm font-semibold">{lesson.name}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
    </Link>
  );
}

const READER_ID = "lesson-reader";

export async function MasterLessonPageView({ segments, language, courseSlug = null }: { segments: string[]; language: "en" | "hi"; courseSlug?: string | null }) {
  // the cached lesson data first; then the viewer's access check (accessMany, one round trip) runs NEXT TO the page's
  // other reads — session, practice count, course — instead of before them (LESSON-PERF, run 44168099476)
  const hierarchyPath = segmentsToHierarchyPath(segments);
  const pre = hierarchyPath ? await loadMasterData(hierarchyPath) : null;
  if (!pre) notFound();
  if (!pre.lesson && pre.children.length === 0) notFound();
  const supabase = await createServerSupabaseClient();
  const [page, session, practiceCount, courseView] = await Promise.all([
    getMasterLessonPage(segments, language, pre),
    getSessionState(supabase),
    pre.node.topicId && isPracticeEnabled() ? servableTopicCounts(supabase, [pre.node.topicId], "PUBLIC_EXAMS").then((m) => m.get(pre.node.topicId as string) ?? 0, () => 0) : Promise.resolve(0),
    pre.lesson ? ExamCourseService.getCourseForReader(courseSlug) : Promise.resolve(null),
  ]);
  if (!page) notFound();
  const { data } = page;

  const pagePath = learnHref(data.node.hierarchyPath, language);
  const signedIn = session.state === "user";
  const lessonId = data.lesson?.documentId ?? null;
  // the course context only when this lesson is part of that (LIVE or staff-previewed) course
  const course = courseView && lessonId && courseView.order.some((l) => l.documentId === lessonId) ? courseView : null;
  const nb = course && lessonId ? neighbours(course.order, lessonId) : { prev: null, next: null, index: -1 };
  // OFFICIAL-SECTION-NAMES-1: inside an exam course the subject reads as that exam's section name (the course subject
  // title); the shared /learn page (no course) keeps the master name
  const courseSubject = course && lessonId ? course.subjects.find((sub) => sub.topics.some((t) => t.lessons.some((l) => l.documentId === lessonId)))?.title ?? null : null;
  // UI-4 D10 / D12: this lesson's topic inside the course — "Lesson x of y" (two or more lessons) and whether the topic is learned
  // once this lesson is read (every OTHER lesson of the topic already read); unknown outside a course → not claimed
  const courseTopic = course && lessonId ? course.subjects.flatMap((sub) => sub.topics).find((t) => t.lessons.some((x) => x.documentId === lessonId)) ?? null : null;
  const topicIndex = courseTopic && lessonId ? courseTopic.lessons.findIndex((x) => x.documentId === lessonId) : -1;
  const lessonOf = courseTopic && courseTopic.lessons.length > 1 && topicIndex >= 0 ? `Lesson ${topicIndex + 1} of ${courseTopic.lessons.length}` : null;
  const topicLearnedAfter = !!courseTopic && courseTopic.lessons.every((x) => x.documentId === lessonId || x.status === "COMPLETED");
  const practice = practiceAction(data.node.topicId, practiceCount);
  const courseQuery = course ? `?${new URLSearchParams({ course: course.exam.slug })}` : "";

  let progress = page.progress;
  if (progress && progress !== "COMPLETED" && data.lesson && page.shown) {
    // opening the lesson records READING and the server-side reading session (server only; a failure only skips the
    // record). COURSE-UX-1: on every open until completed — the session keeps its FIRST start
    const r = await saveLessonProgressAction({ documentId: data.lesson.documentId, language: page.shown, status: "READING" }).catch(() => null);
    if (r?.ok) progress = r.status;
  }

  const version = data.lesson ? (page.shown === "hi" && data.lesson.hi ? data.lesson.hi : data.lesson.en) : null;
  const title = version?.meta.title || data.node.name;
  const headings = page.body ? page.body.blocks.flatMap((b) => (b.type === "heading" && b.level === 2 ? [{ id: b.id, text: b.text }] : [])) : [];
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      generateBreadcrumbSchema([{ label: "Home", href: "/" }, ...data.breadcrumbs.map((b) => ({ label: b.name, ...(b.href ? { href: b.href } : {}) }))]),
      // CA-7 SEO-HYGIENE-1: QA test content is never described to search engines
      ...(version && !data.lesson?.isTestContent
        ? [
            learningResourceSchema({
              name: title,
              description: version.meta.summary || null,
              path: pagePath,
              language: page.shown === "hi" ? "hi" : "en",
              isFree: page.access === "FREE",
              datePublished: data.lesson?.publishedAt || null,
              about: [data.node.name, ...(data.node.topicName && data.node.topicName !== data.node.name ? [data.node.topicName] : []), ...(data.node.subjectName ? [data.node.subjectName] : [])],
            }),
          ]
        : []),
    ],
  };

  // LEARN-CANONICAL L2 (decision 118): the lesson ends with ONE clear action — "Practice N on this topic" (the real count,
  // at most 10) — and the next lesson of the course as a link
  const topicName = courseTopic?.title ?? data.node.topicName ?? data.node.name;
  const endActions = (learned: boolean) => (
    <div className="flex flex-col gap-2" data-lesson-end="">
      {learned && (
        <p className={l.learned} data-lesson-learned="">
          <span className={l.learnedText}>
            <span className={l.learnedTitle}>Lesson done</span>
            <span className={l.learnedReason}>{topicName}: learned</span>
          </span>
          <TopicRail steps={{ learned: true }} topic={topicName} />
        </p>
      )}
      {practice && (
        <ButtonLink href={practice.href} variant="primary" size="lg" className="min-h-12 self-start" data-testid="lesson-practice">
          {lessonEndPracticeLabel(practice.count)}
        </ButtonLink>
      )}
      {nb.next && (
        <Link href={nb.next.href} className="focus-ring inline-flex min-h-12 items-center self-start rounded-control text-body font-semibold text-primary-700 hover:underline" data-testid="lesson-next-after">
          Next lesson: {nb.next.name} →
        </Link>
      )}
    </div>
  );
  const after = endActions(false);

  const onThisPage = (testId: string) => (
    <ul className="flex flex-col" data-testid={testId}>
      {headings.map((h) => (
        <li key={h.id}>
          <a href={`#${headingAnchor(h.id)}`} data-otp={headingAnchor(h.id)} className="focus-ring flex min-h-12 items-center rounded-control border-l-2 border-transparent px-2 text-body-sm text-fg hover:bg-ink-50 aria-[current=location]:border-primary-700 aria-[current=location]:bg-primary-50 aria-[current=location]:font-semibold aria-[current=location]:text-primary-800">
            {h.text}
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    // data-access-tier / data-access-locked: the central check's answer for this lesson (public — the lists show the same
    // Pro locks); LESSON-PERF-B3's live gate reads them to prove the cached anonymous answer follows an admin change
    <div id={READER_ID} suppressHydrationWarning className={`group/reader py-8 lg:py-12 ${l.reader}`} data-master-lesson="" data-access-tier={data.lesson ? page.access : undefined} data-access-locked={data.lesson ? String(page.locked) : undefined}>
      {/* focus mode is restored before paint (no flash, no layout shift) */}
      <script dangerouslySetInnerHTML={{ __html: focusModeScript(READER_ID) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(jsonLd) }} />
      {page.body && <ReadingProgressBar />}
      {page.body && signedIn && lessonId && page.shown && <ReadingTracker documentId={lessonId} language={page.shown} lastBlockId={page.lastBlockId} resume={progress === "READING"} save={recordReadingAction} />}

      <div
        className={`mx-auto grid w-full max-w-[1280px] gap-8 px-4 md:px-6 lg:px-8 ${course ? "lg:grid-cols-[16rem_minmax(0,1fr)_12rem]" : "lg:grid-cols-[minmax(0,1fr)_12rem]"} group-data-[focus=on]/reader:lg:grid-cols-[minmax(0,1fr)]`}
      >
        {course && lessonId && (
          <aside className="hidden lg:block group-data-[focus=on]/reader:lg:hidden">
            <div className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto pr-2">
              <CourseOutline course={course} current={lessonId} />
            </div>
          </aside>
        )}

        <div className="mx-auto flex w-full min-w-0 max-w-[720px] flex-col gap-6">
          <nav aria-label="Breadcrumbs" className="flex flex-wrap items-center gap-x-2 text-body-sm text-fg-secondary">
            {course && (
              <span className="inline-flex items-center gap-2">
                <Link href={`/exams/${course.exam.slug}/course`} className="focus-ring inline-flex min-h-12 items-center font-medium hover:text-fg">
                  {course.exam.title} course
                </Link>
                <span aria-hidden="true">›</span>
              </span>
            )}
            {data.breadcrumbs.map((b, i) => (
              <span key={i} className="inline-flex items-center gap-2">
                {i > 0 && <span aria-hidden="true">›</span>}
                {b.href && i < data.breadcrumbs.length - 1 ? (
                  <Link href={b.href} className="focus-ring inline-flex min-h-12 items-center font-medium hover:text-fg">
                    {b.name}
                  </Link>
                ) : (
                  <span aria-current={i === data.breadcrumbs.length - 1 ? "page" : undefined}>{b.name}</span>
                )}
              </span>
            ))}
          </nav>

          <article className={l.article} data-article="">
            <header className={l.lessonHead}>
              <p className={l.kicker}>
                {/* COURSE-POLISH-1: "<Subject> · <Topic>" — never the internal level word */}
                {[courseSubject ?? data.node.subjectName, data.node.topicName].filter(Boolean).join(" · ") || "Lesson"}
              </p>
              <h1 className={l.lessonTitle}>{title}</h1>
              {version?.meta.summary && <p className={l.summary}>{version.meta.summary}</p>}
              {page.body && (
                <div className={l.metaLine}>
                  {lessonOf && <span data-lesson-of="">{lessonOf}</span>}
                  {page.minutes !== null && (
                    <span className="inline-flex items-center gap-1 text-body-sm text-fg-secondary" data-testid="lesson-minutes">
                      <Clock aria-hidden="true" className="size-4" /> {page.minutes} min read
                    </span>
                  )}
                  {data.lesson?.hi && (
                    // UI-4 D6: the compact EN · हिं switch (only when Hindi is published); full names for screen readers
                    <span className={l.toggle} role="group" aria-label="Lesson language" data-testid="lesson-language-toggle">
                      <Link href={`${learnHref(data.node.hierarchyPath, "en")}${courseQuery}`} aria-current={page.shown === "en" ? "true" : undefined} lang="en" aria-label="English">
                        EN
                      </Link>
                      <Link href={`${learnHref(data.node.hierarchyPath, "hi")}${courseQuery}`} aria-current={page.shown === "hi" ? "true" : undefined} lang="hi" aria-label="हिंदी">
                        हिं
                      </Link>
                    </span>
                  )}
                  {updatedText(data.lesson?.publishedAt) && <span data-lesson-updated="">{updatedText(data.lesson?.publishedAt)}</span>}
                  <span className="ml-auto">
                    <FocusToggle rootId={READER_ID} icon={<Focus aria-hidden="true" className="size-4" />} />
                  </span>
                </div>
              )}
            </header>

            {language === "hi" && data.lesson && !data.lesson.hi && (
              <p className="rounded-card border border-line bg-surface-sunken px-4 py-3 text-body-sm text-fg-secondary" data-testid="lesson-language-note">
                Hindi coming soon. This lesson is shown in English for now.
              </p>
            )}

            {!data.lesson ? (
              <p className="text-body text-fg-secondary">This lesson is being written. Its parts below already have lessons.</p>
            ) : page.locked && page.teaser ? (
              <>
                {page.teaser.outline.length > 0 && (
                  <section aria-labelledby="outline-h">
                    <h2 id="outline-h" className="mb-2 text-h3 font-semibold text-fg">
                      In this lesson
                    </h2>
                    <ul className="ml-5 list-disc text-body text-fg">
                      {page.teaser.outline.map((o, i) => (
                        <li key={i}>{o}</li>
                      ))}
                    </ul>
                  </section>
                )}
                {page.accessUnknown ? (
                  // RESIL-ACCESS R16: the check did not answer — never the Pro panel or a /billing link
                  <AccessUnknownPanel />
                ) : (
                <section className={`${PAYWALL_SELECTOR.slice(1)} flex flex-col items-center gap-3 rounded-card border border-line bg-surface-sunken p-6 text-center`} data-testid="learning-locked-panel">
                  <Lock aria-hidden="true" className="size-6 text-fg-secondary" />
                  <h2 className="text-h3 font-semibold text-fg">This lesson is part of Courage Library PRO</h2>
                  <p className="text-body text-fg-secondary">The full lesson, worked examples and exam traps are in PRO.</p>
                  <ButtonLink href="/billing" variant="secondary" size="lg" className="min-h-12">
                    See PRO
                  </ButtonLink>
                </section>
                )}
              </>
            ) : page.body && lessonId ? (
              <>
                {headings.length > 1 && (
                  <details className="rounded-card border border-line lg:hidden">
                    <summary className="focus-ring flex min-h-12 cursor-pointer items-center rounded-card px-4 text-body-sm font-semibold text-fg">On this page</summary>
                    <div className="px-2 pb-2">{onThisPage("on-this-page-phone")}</div>
                  </details>
                )}
                <div lang={page.shown ?? "en"} className="text-body text-fg">
                  <LessonBlocksRenderer blocks={page.body.blocks} links={page.body.links} Math={KatexMath} check={{ documentId: lessonId, language: page.shown ?? "en", answered: page.answered, answer: answerQuickCheckAction }} />
                </div>
                {progress ? (
                  <LessonComplete documentId={lessonId} language={page.shown ?? "en"} pagePath={pagePath} completed={progress === "COMPLETED"} evidence={page.evidence} completeAction={completeLessonAction} after={endActions(topicLearnedAfter)} doneIcon={<CheckCircle2 aria-hidden="true" className="size-5" />} coinIcon={<Coins aria-hidden="true" className="size-5" />} />
                ) : (
                  <div className="flex flex-col gap-4 border-t border-line pt-6">
                    <p className="text-body text-fg-secondary">
                      <Link href={`/auth/login?${new URLSearchParams({ next: `${pagePath}${courseQuery}` })}`} className="focus-ring font-semibold text-link underline underline-offset-2">
                        Sign in
                      </Link>{" "}
                      to save your progress.
                    </p>
                    {after}
                  </div>
                )}
              </>
            ) : null}
          </article>

          {data.notes.length > 0 && (
            // COURSE-POLISH-1: only exams that have a PUBLISHED exam note for this lesson
            <section aria-labelledby="notes-h" className="flex flex-col gap-2" data-testid="exam-notes">
              <h2 id="notes-h" className="text-h3 font-semibold text-fg">
                Exam notes
              </h2>
              <ul className="flex flex-wrap gap-2">
                {data.notes.map((n) => (
                  <li key={n.href}>
                    <Link href={n.href} className="focus-ring inline-flex min-h-12 items-center rounded-control border border-line px-3 text-body font-medium text-link hover:bg-ink-50">
                      {n.examTitle} exam note
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {course && (
            <div className="hidden gap-3 lg:flex">
              <PrevLink lesson={nb.prev} />
              <NextLink lesson={nb.next} />
            </div>
          )}

          {!page.body && practice && (
            <div>
              <ButtonLink href={practice.href} variant="primary" size="lg" className="min-h-12">
                {practice.label}
              </ButtonLink>
            </div>
          )}

          {data.children.length > 0 && (
            <section aria-labelledby="parts-h" className="flex flex-col gap-2">
              <h2 id="parts-h" className="text-h3 font-semibold text-fg">
                Go deeper
              </h2>
              <ul className="flex flex-col">
                {data.children.map((c) => (
                  <li key={c.href}>
                    <Link href={c.href} className="focus-ring flex min-h-12 items-center gap-3 rounded-control px-3 hover:bg-ink-50">
                      <BookOpen aria-hidden="true" className="size-5 text-primary-600" />
                      <span className="text-body font-medium text-fg">{c.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

        </div>

        <aside className="hidden lg:block group-data-[focus=on]/reader:lg:hidden">
          {headings.length > 1 && (
            <nav aria-label="On this page" className="sticky top-20 flex flex-col gap-1">
              <p className="px-2 text-caption font-semibold uppercase tracking-wide text-fg-secondary">On this page</p>
              {onThisPage("on-this-page")}
            </nav>
          )}
        </aside>
      </div>

      {course && lessonId && (
        // phones: Previous / Outline / Next — at the bottom edge; above the student bottom nav only when it shows (UI-0 reading
        // mode hides it whenever the lesson has a body)
        <div
          className={`sticky z-20 mt-6 flex items-center gap-1 border-t border-line bg-surface px-2 lg:hidden ${signedIn && !page.body ? "bottom-[calc(4rem+1px+env(safe-area-inset-bottom))]" : "bottom-0 pb-[env(safe-area-inset-bottom)]"}`}
          data-testid="lesson-bottom-bar"
        >
          <PrevLink lesson={nb.prev} />
          {/* COURSE-POLISH-1: the outline sheet is a native popover — no client code on the lesson page */}
          <button type="button" popoverTarget="course-outline-sheet" className="focus-ring inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-control px-3 text-body-sm font-semibold text-fg hover:bg-ink-50" data-testid="outline-open">
            <BookOpen aria-hidden="true" className="size-5" />
            Outline
          </button>
          <div id="course-outline-sheet" popover="auto" role="dialog" aria-label={`${course.exam.title} course outline`} className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full overflow-y-auto rounded-t-card border border-line bg-surface p-0 text-fg backdrop:bg-ink-900/40">
            <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2">
              <p className="text-body font-semibold">Course outline</p>
              <button type="button" popoverTarget="course-outline-sheet" popoverTargetAction="hide" className="focus-ring inline-flex size-12 items-center justify-center rounded-control hover:bg-ink-50" aria-label="Close outline">
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>
            <div className="p-2">
              <CourseOutline course={course} current={lessonId} />
            </div>
          </div>
          <NextLink lesson={nb.next} />
        </div>
      )}
    </div>
  );
}
