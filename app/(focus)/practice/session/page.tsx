import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ClipboardList } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Container } from "@/components/ui/layout";
import { PRACTICE_SET_CONTAINER_STYLE } from "@/lib/practice/set-layout";
import { PracticeRunner } from "@/components/practice/practice-runner";
import { PRACTICE_COPY } from "@/content/practice";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { userContentLanguage } from "@/lib/exams/exam-page-server";
import { isPracticeEnabled } from "@/lib/practice/flag";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { DIAGNOSTIC_SIZE, parseSetSize, pickDiagnostic, pickUnits, type PracticeMode } from "@/lib/practice/engine";
import { examSections, loadPracticeContent, practiceExams, topicArticles, topicCandidates, topicContext, topicUnits } from "@/lib/practice/server";
import { MockRulesService } from "@/services/mock-rules.service";
import { SEE_PRO, TOPIC_LIMIT_COPY } from "@/lib/mocks/rules";
import { isPaymentsEnabled } from "@/config/payments";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: PRACTICE_COPY.title, robots: { index: false, follow: false } };

interface Props {
  searchParams: Promise<{ topic?: string; exam?: string; mode?: string; n?: string }>;
}

const ID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * F2 (#79): one practice set, built on the server. Topic set: n (5 / 10 / 20) servable questions of the topic, never
 * seen first, then least recently answered. Diagnostic: 10 questions across the exam's sections (same engine). The
 * runner receives text + options only; every answer is checked by fn_check_practice_answer.
 * PASSAGE-GROUPS P2b (owner 29 Dec 2026, §10): a topic set also takes whole reading / cloze sets (a set with any question
 * in the topic), never cut, in passage order, each counting as its n questions; the diagnostic takes none (Q6).
 */
export default async function PracticeSessionPage({ searchParams }: Props) {
  if (!isPracticeEnabled()) notFound();
  const p = await searchParams;
  const C = PRACTICE_COPY;
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  const back = `/practice${p.exam ? `?exam=${encodeURIComponent(p.exam)}` : ""}`;

  if (session.state !== "user") {
    const here = `/practice/session?${new URLSearchParams(Object.entries(p).filter(([, v]) => typeof v === "string") as Array<[string, string]>)}`;
    return (
      <Container className="py-10">
        <EmptyState
          icon={<ClipboardList />}
          title={C.signIn}
          description={C.signInLead}
          action={<ButtonLink href={`/auth/login?next=${encodeURIComponent(here)}`}>{C.signIn}</ButtonLink>}
        />
      </Container>
    );
  }
  const userId = session.user.id;
  const language = await userContentLanguage();
  const exams = await practiceExams(supabase, userId);
  const exam = exams.find((e) => e.slug === p.exam) ?? null;

  let mode: PracticeMode = "TOPIC";
  let title: string = C.title;
  let questionIds: string[] = [];
  let setVersions: Map<string, string> | undefined; // PASSAGE-GROUPS P2b: server only — which version of each set question
  const topicNames: Record<string, string> = {};
  let nextTopicHref: string | null = null;
  let againHref = back;

  if (p.mode === "diagnostic" && exam) {
    mode = "DIAGNOSTIC";
    title = C.diagnostic.title(exam.title);
    const sections = await examSections(supabase, exam.id);
    const topicIds = sections.flatMap((s) => s.topics.map((t) => t.id));
    sections.forEach((s) => s.topics.forEach((t) => (topicNames[t.id] = t.name)));
    const cands = await topicCandidates(supabase, userId, topicIds, exam.id); // EXAM-QUESTION-LINK-1: this exam only
    questionIds = pickDiagnostic(sections.map((s) => ({ sectionId: s.id, candidates: s.topics.flatMap((t) => cands.get(t.id) ?? []) })), DIAGNOSTIC_SIZE);
    againHref = `/practice/session?${new URLSearchParams({ exam: exam.slug, mode: "diagnostic" })}`;
  } else if (p.topic && ID_RX.test(p.topic)) {
    const topic = await topicContext(supabase, p.topic);
    if (!topic) notFound();
    // MOCK-RULES 2a: a Topic Test counts when it starts (the diagnostic never does); a Free-limited student has 3 per IST day.
    // The database records the start or refuses it; when it cannot be asked, nothing is served (fail closed).
    const started = await MockRulesService.startTopicTest(userId, topic.id);
    if (!started) {
      return (
        <Container className="py-10">
          <EmptyState icon={<ClipboardList />} title="This topic test could not start" description="Please try again in a moment." action={<ButtonLink href={back}>{C.end.allTopics}</ButtonLink>} />
        </Container>
      );
    }
    if (started.decision === "TOPIC_LIMIT") {
      const limit = started.limit ?? started.used;
      return (
        <Container className="flex max-w-3xl flex-col gap-4 py-8 lg:py-10" data-topic-limit="">
          <header className="flex flex-col gap-1">
            <p className="text-body-sm font-semibold text-fg-secondary">{C.title}</p>
            <h1 className="text-h1 font-bold text-fg">{topic.name}</h1>
          </header>
          <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5">
            <div className="rounded-control border border-line bg-surface-sunken px-3.5 py-3">
              <p className="text-body-sm font-semibold text-fg">{TOPIC_LIMIT_COPY.title(Math.min(started.used, limit), limit)}</p>
              <p className="text-body-sm text-fg-secondary">{TOPIC_LIMIT_COPY.detail}</p>
            </div>
            {isPaymentsEnabled() ? (
              <a href={SEE_PRO.href} className="focus-ring inline-flex min-h-11 items-center self-start font-semibold text-link" data-see-pro="">
                {SEE_PRO.label}
              </a>
            ) : null}
          </div>
          <p className="text-body-sm text-fg-secondary">{TOPIC_LIMIT_COPY.howItCounts}</p>
          <ButtonLink href={back} variant="secondary" className="self-start">
            {C.end.allTopics}
          </ButtonLink>
        </Container>
      );
    }
    const n = parseSetSize(p.n);
    title = topic.name;
    topicNames[topic.id] = topic.name;
    // EXAM-QUESTION-LINK-1: the exam's own questions; from an exam-agnostic lesson, active exams' questions only
    const pool = await topicUnits(supabase, userId, topic.id, exam ? exam.id : "PUBLIC_EXAMS", language);
    questionIds = pickUnits(pool.units, n);
    setVersions = pool.setVersions;
    againHref = `/practice/session?${new URLSearchParams({ topic: topic.id, ...(exam ? { exam: exam.slug } : {}), n: String(n) })}`;
    if (exam) {
      const all = (await examSections(supabase, exam.id)).flatMap((s) => s.topics);
      const i = all.findIndex((t) => t.id === topic.id);
      const next = i >= 0 ? all[i + 1] : undefined;
      if (next) nextTopicHref = `/practice/session?${new URLSearchParams({ topic: next.id, exam: exam.slug, n: String(n) })}`;
    }
  } else {
    notFound();
  }

  const { questions, passages } = await loadPracticeContent(supabase, questionIds, language, setVersions);
  const hasSet = questions.some((q) => q.passage);
  const articles = await topicArticles([...new Set(questions.map((q) => q.topicId).filter((t): t is string => Boolean(t)))]);

  return (
    <Container className="flex max-w-3xl flex-col gap-4 py-6 lg:py-8" style={hasSet ? PRACTICE_SET_CONTAINER_STYLE : undefined}>
      {/* UI-3: the question first — a quiet header (the set's name), then the player */}
      <header className="flex flex-col gap-1">
        <p className="text-body-sm font-semibold text-fg-secondary">{C.title}</p>
        <h1 className="font-heading text-h3 font-semibold text-fg">{title}</h1>
      </header>
      {questions.length === 0 ? (
        <EmptyState icon={<ClipboardList />} title={C.end.empty} action={<ButtonLink href={back}>{C.end.allTopics}</ButtonLink>} />
      ) : (
        <PracticeRunner
          setId={randomUUID()}
          mode={mode}
          title={title}
          questions={questions}
          passages={passages}
          topicNames={topicNames}
          articles={articles}
          againHref={againHref}
          nextTopicHref={nextTopicHref}
          chooseHref={back}
          canAddToMemoryLock={isMemoryLockEnabled()}
        />
      )}
    </Container>
  );
}
