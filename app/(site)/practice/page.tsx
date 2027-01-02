import React from "react";
import Link from "next/link";
import { Bookmark, BookOpen, ChevronRight, Zap } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { Container } from "@/components/ui/layout";
import { Card, CardBody, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
// UI-3 (owner, 2 Jan 2027): the chooser's copies of the UI-0 pieces (no student-ui class map as JS on this route);
// back to components/student/buttons + row-list when UI-CSS-MAP-WEIGHT lands
import { ChooserButton, Row, RowCard, RowList, RowText, SectionHead } from "./chooser-parts";
import ch from "./chooser.module.css";
import { PRACTICE_CHOOSER_COPY as CH, PRACTICE_COPY } from "@/content/practice";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { formatNumber } from "@/lib/format";
import { isPracticeEnabled } from "@/lib/practice/flag";
import { SET_SIZES, parseSetSize } from "@/lib/practice/engine";
import { examSections, openMistakesByTopic, practiceExams } from "@/lib/practice/server";
import { constructMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

// SEO-CANONICAL-1 (owner 2026-11-15): self-canonical (it is in the sitemap); title / description stay the site defaults
export const metadata = constructMetadata({ canonicalUrl: "/practice" });

// UX-2b.3 (F-01): every card links to a route that works today. Practice here draws on the questions a student
// got wrong in mocks; topic-by-topic practice sessions do not exist yet, so nothing below promises them.
const CARDS = [
  {
    id: "drill",
    icon: Zap,
    title: "Drill your mistakes",
    description:
      "Pick 5 to 20 questions from your mistakes, highest priority first. Answer one correctly twice in a row in a drill and it counts as mastered.",
    href: "/mistakes/drill",
    cta: "Start a drill",
    variant: "primary" as const,
  },
  {
    id: "bookmarked",
    icon: Bookmark,
    title: "Bookmarked mistakes",
    description: "Go back to the mistakes you bookmarked and review their solutions.",
    href: "/mistakes?bookmarked=true",
    cta: "Open bookmarked mistakes",
    variant: "secondary" as const,
  },
];

interface Props {
  searchParams: Promise<{ exam?: string; n?: string }>;
}

/**
 * F2 (#79): with PRACTICE_ENABLED, /practice is topic practice — exam (the student's goals first) → section → topic
 * (servable question count; topics with 0 hidden), set size 5 / 10 / 20, a 10-question diagnostic, and Mistake drills as
 * a clear second entry. With the flag off it is the Mistake-drills hub below.
 * UI-3 (approved mockup tab "Practice · choose", owner D7, 1 Jan 2027): "Suggested for you" = this exam's topics with the
 * most OPEN mistakes in the student's Mistake Vault (no accuracy and no topic rail until their data is on main); 5 / 10 / 20
 * as one segmented choice; subjects fold open to their topics (a native <details>: no script); ONE blue button that says
 * exactly what starts (the top suggestion, else the diagnostic). Question counts are the real servable counts.
 */
export default async function PracticePage({ searchParams }: Props) {
  if (!isPracticeEnabled()) return <MistakeDrillsHub />;
  const params = await searchParams;
  const C = PRACTICE_COPY;
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  const userId = session.state === "user" ? session.user.id : null;
  const exams = await practiceExams(supabase, userId);
  const exam = exams.find((e) => e.slug === params.exam) ?? exams[0] ?? null;
  const n = parseSetSize(params.n);
  const sections = exam ? await examSections(supabase, exam.id) : [];
  const anyTopic = sections.some((s) => s.topics.length > 0);
  const q = (over: Record<string, string>) => `/practice?${new URLSearchParams({ ...(exam ? { exam: exam.slug } : {}), n: String(n), ...over }).toString()}`;
  const topicHref = (topicId: string) => `/practice/session?${new URLSearchParams({ topic: topicId, ...(exam ? { exam: exam.slug } : {}), n: String(n) })}`;
  const all = sections.flatMap((s) => s.topics.map((t) => ({ ...t, section: s.name })));
  const open = userId && all.length ? await openMistakesByTopic(supabase, userId, all.map((t) => t.id)) : new Map<string, number>();
  const suggested = all
    .filter((t) => (open.get(t.id) ?? 0) > 0)
    .sort((x, y) => (open.get(y.id) ?? 0) - (open.get(x.id) ?? 0) || x.name.localeCompare(y.name))
    .slice(0, 3);
  const diagnosticHref = exam ? `/practice/session?${new URLSearchParams({ exam: exam.slug, mode: "diagnostic" })}` : null;

  return (
    <Container className={ch.page} data-practice-chooser="">
      <header>
        <h1 className={ch.title}>{C.title}</h1>
        <p className={ch.lead}>{exam ? CH.lead(exam.title) : C.lead}</p>
        {!userId && (
          <p className={ch.lead}>
            <Link href="/auth/login?next=%2Fpractice" className="focus-ring inline-flex min-h-12 items-center font-medium text-link underline underline-offset-2">
              {C.signIn}
            </Link>{" "}
            — {C.signInLead}
          </p>
        )}
      </header>

      {exams.length === 0 || !exam ? (
        <EmptyState icon={<BookOpen />} title={C.noExams} />
      ) : (
        <>
          {exams.length > 1 && (
            <nav aria-label={C.examLabel} className={ch.exams}>
              {exams.map((e) => (
                <Link key={e.id} href={`/practice?${new URLSearchParams({ exam: e.slug, n: String(n) })}`} aria-current={e.id === exam.id ? "page" : undefined} className={ch.exam}>
                  {e.title}
                </Link>
              ))}
            </nav>
          )}

          {suggested.length > 0 && (
            <section aria-labelledby="suggested-title" data-practice-suggested="">
              <SectionHead id="suggested-title" title={CH.suggested} />
              <RowList labelledBy="suggested-title">
                {suggested.map((t) => (
                  <Row key={t.id} title={t.name} meta={`${t.section} · ${CH.openMistakes(open.get(t.id) ?? 0)}`} href={topicHref(t.id)} />
                ))}
              </RowList>
            </section>
          )}

          <section aria-labelledby="size-title">
            <SectionHead id="size-title" title={CH.howMany} />
            <nav aria-label={C.setSize} className={ch.seg}>
              {SET_SIZES.map((s) => (
                <Link key={s} href={q({ n: String(s) })} aria-current={s === n ? "true" : undefined}>
                  {s}
                </Link>
              ))}
            </nav>
          </section>

          <section aria-labelledby="topics-title">
            <SectionHead id="topics-title" title={CH.browse} />
            {sections.map((s) => (
              <details key={s.id} className={ch.subject} data-practice-subject="">
                <summary>
                  <RowText title={s.name} meta={s.topics.length ? CH.subjectMeta(s.topics.length, formatNumber(s.topics.reduce((m, t) => m + t.count, 0))) : C.noTopics} />
                  <Icon icon={ChevronRight} size={20} className={ch.chev} />
                </summary>
                <div className={ch.topics}>
                  <RowList label={s.name}>
                    {s.topics.map((t) => (
                      <Row key={t.id} title={t.name} meta={C.questionCount(formatNumber(t.count))} href={topicHref(t.id)} />
                    ))}
                  </RowList>
                </div>
              </details>
            ))}
          </section>

          {anyTopic && diagnosticHref && (
            <section aria-labelledby="diagnostic-title">
              <SectionHead id="diagnostic-title" title={C.diagnostic.title(exam.title)} />
              <RowCard title={C.diagnostic.cta} meta={C.diagnostic.lead} end={suggested.length ? <ChooserButton kind="secondary" href={diagnosticHref}>Start</ChooserButton> : null} />
            </section>
          )}
        </>
      )}

      <section aria-labelledby="drills-title" data-drills-entry="">
        <SectionHead id="drills-title" title={C.drills.title} />
        <RowList label={C.drills.title}>
          <Row title={C.drills.cta} meta={C.drills.text} href="/mistakes/drill" />
        </RowList>
      </section>

      {exam && (suggested[0] || (anyTopic && diagnosticHref)) && (
        <div className={ch.start}>
          {suggested[0] ? <ChooserButton kind="primary" href={topicHref(suggested[0].id)}>{CH.start(n, suggested[0].name)}</ChooserButton> : <ChooserButton kind="primary" href={diagnosticHref!}>{C.diagnostic.cta}</ChooserButton>}
        </div>
      )}
    </Container>
  );
}

/** The pre-F2 page (flag off): Mistake drills and bookmarked mistakes. */
function MistakeDrillsHub() {
  return (
    <Container className="flex flex-col gap-8 py-8 lg:py-12">
      <header className="flex max-w-2xl flex-col gap-2">
        <h1 className="text-h1 font-bold text-fg">Practice</h1>
        <p className="text-body text-fg-secondary">
          Practice the questions you got wrong in mock tests until you get them right.
        </p>
      </header>

      <ul className="grid gap-4 sm:grid-cols-2">
        {CARDS.map((c) => {
          const Icon = c.icon;
          return (
            <li key={c.id}>
              <Card className="h-full">
                <CardHeader>
                  <span
                    aria-hidden="true"
                    className="mb-2 flex size-12 items-center justify-center rounded-card bg-primary-50 text-primary-700"
                  >
                    <Icon className="size-6" />
                  </span>
                  <CardTitle as="h2">{c.title}</CardTitle>
                </CardHeader>
                <CardBody>
                  <CardDescription className="text-body">{c.description}</CardDescription>
                </CardBody>
                <CardFooter>
                  <ButtonLink href={c.href} variant={c.variant} fullWidth>
                    {c.cta}
                  </ButtonLink>
                </CardFooter>
              </Card>
            </li>
          );
        })}
      </ul>

      <p className="flex items-center gap-2 text-body-sm text-fg-secondary">
        <BookOpen aria-hidden="true" className="size-4 shrink-0 text-fg-muted" />
        No mistakes yet? Take a mock test first: every question you get wrong is saved for practice.
        <ButtonLink href="/mock-tests" variant="ghost" size="md" className="-my-2">
          Mock tests
        </ButtonLink>
      </p>
    </Container>
  );
}
