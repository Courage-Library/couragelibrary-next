import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "@/components/icons/server-lucide";
import { PrimaryButton } from "@/components/student/buttons";
import { SectionHead } from "@/components/student/row-list";
import { EmptyState } from "@/components/student/states";
import { TopicRail } from "@/components/student/topic-rail";
import { StatusChip } from "@/components/student/status-chip";
import { getTopicMastery, type TopicMastery } from "@/lib/mastery/topic-status";
import { LearnSearch } from "@/components/learning/learn-search";
import "@/components/learning/lesson-reader.css";
import { constructMetadata } from "@/lib/seo/metadata";
import { lessonLine, plural, practiceShortLabel, subjectLine, topicLearned, topicLine, type LearnSubject, type LearnTopic } from "@/lib/learning/learn-index";
import { LEARN_ALL, loadLearnIndex } from "@/services/learning/learn-index.service";

/** Plain class names, styled only under [data-learn-index] in the one shared Learn stylesheet (lesson-reader.css). A
 * server-side constant: unlike a CSS Module map, nothing here ships as client JS. */
const l = { chev: "lx-chev", chip: "lx-chip", chips: "lx-chips", crumb: "lx-crumb", go: "lx-go", head: "lx-head", item: "lx-item", lead: "lx-lead", line: "lx-line", lineEnd: "lx-line-end", lineMeta: "lx-line-meta", lineText: "lx-line-text", lineTitle: "lx-line-title", link: "lx-link", nested: "lx-nested", note: "lx-note", noteText: "lx-note-text", noteTitle: "lx-note-title", page: "lx-page", practice: "lx-practice", rows: "lx-rows", soon: "lx-soon", title: "lx-title", titleRow: "lx-title-row" } as const;

/**
 * LEARN-CANONICAL L2 (decision 118) — the Learn tab: one place for every lesson, exam → subject → topic → lesson.
 * UI-4 LEARN (owner D1–D15, 1 Jan 2027; mockup "Courage UI v1 · Learn"): register rows, not cards. The tab lists
 * "Continue reading" and the subjects; a subject opens its screen on this same route (?subject=, server-rendered) with
 * every topic in syllabus order — a topic with a lesson shows its lessons and the one rail step with data ("learned" =
 * every lesson read), a topic without one says "Lesson coming soon" with its real "Practice N". TM-1b (owner 2 Jan 2027):
 * on the subject screen, one getTopicMastery call for its topics → StatusChip + TopicRail from fn_topic_status; a status
 * it cannot vouch for ("unknown": signed out, an error, no topic id) keeps the learned-only rail (fails closed, nothing
 * invented). Every lesson is free (no lock, no Pro tag). The search is the only client island. English UI (R9).
 */
export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ exam?: string | string[]; q?: string | string[]; subject?: string | string[] }>;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export const metadata: Metadata = constructMetadata({
  title: "Learn — free lessons for every exam topic",
  description: "Short lessons for the topics in your exam, organised by subject and topic. Free for everyone.",
  canonicalUrl: "/learn",
});

function LessonRows({ topic }: { topic: LearnTopic }) {
  return (
    <ul className={l.nested}>
      {topic.lessons.map((x) => (
        <li key={x.id}>
          <Link href={x.href} className={l.line} data-learn-lesson="" data-learn-status={x.status}>
            <span className={l.lineText}>
              <span className={l.lineTitle}>{x.title}</span>
              <span className={l.lineMeta}>{lessonLine(x)}</span>
            </span>
            <span className={l.chev} aria-hidden="true">
              ›
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** One topic of the subject screen: one lesson = the whole row opens it; several = the topic line, then its lessons. */
function TopicItem({ topic, mastery }: { topic: LearnTopic; mastery?: Readonly<TopicMastery> }) {
  const known = mastery && mastery.status !== "unknown" && mastery.steps ? mastery : null;
  const chip = known ? <StatusChip status={known.status === "unknown" ? null : known.status} /> : null;
  if (topic.state === "COMING_SOON") {
    return (
      <li className={`${l.item} ${l.soon}`} data-learn-soon-topic="">
        <div className={l.line}>
          <span className={l.lineText}>
            <span className={l.lineTitle}>{topic.title}</span>
            <span className={l.lineMeta}>Lesson coming soon</span>
          </span>
          {chip}
          {topic.practice && (
            <Link href={topic.practice.href} className={l.practice} data-learn-practice="">
              {practiceShortLabel(topic.practice.count)}
            </Link>
          )}
        </div>
      </li>
    );
  }
  const rail = (
    <>
      {chip}
      <TopicRail steps={known ? known.steps : { learned: topicLearned(topic) }} topic={topic.title} />
    </>
  );
  const only = topic.lessons.length === 1 ? topic.lessons[0] : null;
  return (
    <li className={l.item} data-learn-topic="">
      {only ? (
        <Link href={only.href} className={l.line} data-learn-lesson="" data-learn-status={only.status}>
          <span className={l.lineText}>
            <span className={l.lineTitle}>{topic.title}</span>
            <span className={l.lineMeta}>{[only.title !== topic.title ? only.title : null, lessonLine(only)].filter(Boolean).join(" · ")}</span>
          </span>
          <span className={l.lineEnd}>{rail}</span>
        </Link>
      ) : (
        <>
          <div className={l.line}>
            <span className={l.lineText}>
              <span className={l.lineTitle}>{topic.title}</span>
              <span className={l.lineMeta}>{topicLine(topic)}</span>
            </span>
            <span className={l.lineEnd}>{rail}</span>
          </div>
          <LessonRows topic={topic} />
        </>
      )}
    </li>
  );
}

function SubjectScreen({ subject, backHref, backLabel, mastery }: { subject: LearnSubject; backHref: string; backLabel: string; mastery: ReadonlyMap<string, Readonly<TopicMastery>> | null }) {
  return (
    <section aria-labelledby="learn-subject-h" data-learn-subject-panel={subject.slug}>
      <Link href={backHref} className={l.crumb} data-learn-crumb="">
        Learn <span aria-hidden="true">›</span> {backLabel}
      </Link>
      <h2 id="learn-subject-h" className={l.title}>
        {subject.title}
      </h2>
      <p className={l.lead}>{subjectLine(subject)}</p>
      <ul className={l.rows} aria-label={`${subject.title} topics`}>
        {subject.topics.map((t) => (
          <TopicItem key={t.key} topic={t} mastery={t.topicId ? mastery?.get(t.topicId.toLowerCase()) : undefined} />
        ))}
      </ul>
    </section>
  );
}

export default async function LearnPage({ searchParams }: Props) {
  const sp = await searchParams;
  const view = await loadLearnIndex(first(sp.exam), first(sp.subject));
  const query = (first(sp.q) || "").slice(0, 80);
  // TM-1b: one status read for the subject screen (its topics, well under the 200-id limit); the tab and visitors read none
  const ids = view.subject ? view.subject.topics.map((t) => t.topicId).filter((x): x is string => !!x) : [];
  const mastery = view.signedIn && ids.length ? await getTopicMastery(ids) : null;
  const all = `/learn?${new URLSearchParams({ exam: LEARN_ALL })}`;
  const examHref = (slug: string) => `/learn?${new URLSearchParams({ exam: slug })}`;
  const examKey = view.exam ? view.exam.slug : LEARN_ALL;
  const subjectHref = (slug: string) => `/learn?${new URLSearchParams({ exam: examKey, subject: slug })}`;
  const c = view.continueLesson;

  return (
    <div className={l.page} data-learn-index="" data-learn-mode={view.mode}>
      <header className={l.head}>
        <div className={l.titleRow}>
          <h1 className={l.title}>Learn</h1>
        </div>
        {view.exams.length >= 1 && (
          <nav aria-label="Your exams" className={l.chips} data-learn-exams="">
            {view.exams.map((e) => (
              <Link key={e.slug} href={examHref(e.slug)} aria-current={view.exam?.slug === e.slug ? "page" : undefined} className={l.chip}>
                {e.title}
              </Link>
            ))}
            {view.addExamHref && (
              <Link href={view.addExamHref} className={l.chip} data-learn-add-exam="">
                <Plus aria-hidden="true" className="size-4" />
                Add exam
              </Link>
            )}
          </nav>
        )}
        <p className={l.lead}>
          {view.exam ? `Short lessons for the topics in ${view.exam.title}. Free for everyone.` : "Short lessons for every topic, by subject. Free for everyone."}
        </p>
      </header>

      {view.mode === "ALL" && view.chooseExamHref && (
        <section className={l.note} data-learn-choose-exam="">
          <h2 className={l.noteTitle}>Pick your exam to see its lessons in order</h2>
          <p className={l.noteText}>Until then, here are all lessons by subject.</p>
          <span>
            <PrimaryButton href={view.chooseExamHref}>Choose exam</PrimaryButton>
          </span>
        </section>
      )}

      {view.mode === "ALL" && !view.chooseExamHref && view.exams[0] && (
        <Link href={examHref(view.exams[0].slug)} className={l.link} data-learn-back-to-exam="">
          ‹ {view.exams[0].title} lessons
        </Link>
      )}

      {view.mode === "PARTIAL" && view.exam && (
        <section className={l.note} data-learn-partial="">
          <h2 className={l.noteTitle}>{view.exam.title} lessons are being written</h2>
          <p className={l.noteText}>The full course opens soon. Lessons below already cover topics in {view.exam.title}.</p>
        </section>
      )}

      {view.mode === "EMPTY" && view.exam ? (
        <EmptyState
          title={`No lessons for ${view.exam.title} yet`}
          when="Lessons for this exam are being written. Lessons for other exams may already cover some of its topics."
          action={{ href: all, label: "See all lessons" }}
          headingLevel={2}
        />
      ) : view.subjects.length === 0 ? (
        <EmptyState title="No lessons yet" when="The first lessons are being written." headingLevel={2} />
      ) : (
        <LearnSearch subjects={view.subjects} allLessonsHref={view.mode === "ALL" ? null : all} initialQuery={query}>
          {view.subject ? (
            <SubjectScreen subject={view.subject} backHref={view.exam ? examHref(view.exam.slug) : view.exams.length ? all : "/learn"} backLabel={view.exam ? view.exam.title : "All lessons"} mastery={mastery} />
          ) : (
            <>
              {c && (
                <section aria-labelledby="learn-continue-h" data-learn-continue="">
                  <SectionHead id="learn-continue-h" title="Continue reading" />
                  <Link href={c.href} className={l.line}>
                    <span className={l.lineText}>
                      <span className={l.lineTitle}>{c.title}</span>
                      <span className={l.lineMeta}>
                        {[c.subject, c.topic !== c.title ? c.topic : null, c.minutesLeft ? `${c.minutesLeft} min left` : null, c.percent ? `${c.percent}% read` : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className={l.go}>Resume</span>
                  </Link>
                </section>
              )}
              <section aria-labelledby="learn-subjects-h">
                <SectionHead id="learn-subjects-h" title="Subjects" />
                <ul className={l.rows}>
                  {view.subjects.map((s) => (
                    <li key={s.slug} className={l.item}>
                      <Link href={subjectHref(s.slug)} className={l.line} data-learn-subject={s.slug}>
                        <span className={l.lineText}>
                          <span className={l.lineTitle}>{s.title}</span>
                          <span className={l.lineMeta}>
                            {[subjectLine(s), s.lessons > 0 ? plural(s.lessons, "lesson") : null].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        <span className={l.chev} aria-hidden="true">
                          ›
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </LearnSearch>
      )}
    </div>
  );
}
