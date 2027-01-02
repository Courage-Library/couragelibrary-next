"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { TestResultSummary } from "@/services/assessment.service";
import { PassageReview } from "@/components/assessment/passage-block";
import { ReportQuestionButton } from "@/components/practice/report-question-button";
import { AddToMemoryLockButton } from "@/components/memory-lock/add-to-memory-lock-button";
import { AnswerKeyUnavailableNotice } from "@/components/questions/answer-key-notice";
import { CorrectedVersion } from "@/components/questions/corrected-version";
import { PastPaperTag } from "@/components/questions/past-paper-tag";
import { QuestionStem } from "@/components/student/answer/question-stem";
import { AnswerOptions } from "@/components/student/answer/answer-options";
import { AnswerFeedback, type Verdict } from "@/components/student/answer/answer-feedback";
import { BarButton, PlayerBar } from "@/components/student/answer/player-bar";
import { fmtClock, learnHref, questionState, statusChip } from "@/lib/assessment/result-ux";
import { REVIEW_FILTERS, filterReview, reviewCounts, type ReviewFilter } from "@/lib/assessment/review-filter";
import a from "@/components/student/answer/player.module.css";

/**
 * UI-3 (approved mockup tab "Answer review", owner D4 + D6, 1 Jan 2027) — THE answer review of a mock result, the ONE
 * client part of the result page (the summary is server-rendered). One layout on every width:
 *   filters   All · Wrong · Skipped · Marked, with their counts
 *   grid      every question (right green, wrong red, skipped grey; outside the filter faded); a tap jumps to it
 *   question  Q · section · topic, the marks ("Wrong · −0.5"), YOUR time (no average: not computed, and per-question
 *             time is a Pro analysis — D4), Marked; the shared answer player in review mode; the canonical lesson link
 *   bar       Previous / Next within the filter ("Next wrong")
 * The view lives in the URL (?filter=&q=, history.replaceState — no navigation, nothing refetched). The result is the
 * server-loaded, owner-scoped attempt (RESULT-SEC-1); nothing here reads anything else.
 */
type Q = TestResultSummary["reviewQuestions"][number];

const VERDICT: Record<ReturnType<typeof questionState>, Verdict> = { correct: "right", wrong: "wrong", skipped: "skipped", unscored: "unscored" };
const NAV: Record<ReviewFilter, string> = { all: "", wrong: " wrong", skipped: " skipped", marked: " marked" };

export function ResultReview({
  questions,
  passages,
  memoryLockEnabled,
  initialFilter,
  initialQ,
}: {
  questions: Q[];
  passages: NonNullable<TestResultSummary["passages"]>;
  memoryLockEnabled: boolean;
  initialFilter: ReviewFilter;
  initialQ: number | null;
}) {
  const [filter, setFilter] = useState<ReviewFilter>(initialFilter);
  const list = useMemo(() => filterReview(questions, filter), [questions, filter]);
  const [current, setCurrent] = useState<number | null>(initialQ);
  const counts = useMemo(() => reviewCounts(questions), [questions]);
  const idx = Math.max(0, list.findIndex((x) => x.questionOrder === current));
  const q = list[idx] ?? null;
  const head = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    const u = new URL(window.location.href);
    u.searchParams.set("filter", filter);
    if (q) u.searchParams.set("q", String(q.questionOrder));
    else u.searchParams.delete("q");
    u.searchParams.delete("review");
    window.history.replaceState(window.history.state, "", `${u.pathname}${u.search}${u.hash}`);
    if (moved.current) head.current?.focus({ preventScroll: false });
  }, [filter, q]);

  const go = (order: number) => {
    moved.current = true;
    if (!list.some((x) => x.questionOrder === order)) setFilter("all");
    setCurrent(order);
  };
  const pick = (f: ReviewFilter) => {
    moved.current = true;
    setFilter(f);
    setCurrent(filterReview(questions, f)[0]?.questionOrder ?? null);
  };
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx < list.length - 1 ? list[idx + 1] : null;
  const inList = new Set(list.map((x) => x.questionOrder));

  const st = q ? questionState(q) : null;
  return (
    <section id="review" aria-labelledby="review-title" className={a.player} data-result-section="review">
      <h2 id="review-title" className="font-heading text-h3 font-semibold text-cl-charcoal">
        Answer review
      </h2>
      <div role="group" aria-label="Show questions" className={a.filters} data-review-filters="">
        {REVIEW_FILTERS.map((f) => (
          <button key={f.value} type="button" className={a.chip} aria-pressed={filter === f.value} onClick={() => pick(f.value)} data-filter={f.value}>
            {f.label} <span data-filter-count={f.value}>{counts[f.value]}</span>
          </button>
        ))}
      </div>
      <ol className={a.cells} aria-label="Questions" data-review-grid="">
        {questions.map((x) => {
          const s = questionState(x);
          const cls = `${a.cell} ${s === "wrong" ? a.cellWrong : s === "correct" ? "" : a.cellSkipped} ${inList.has(x.questionOrder) ? "" : a.cellOut}`;
          return (
            <li key={x.mockQuestionId}>
              <button type="button" className={cls} aria-current={q?.questionOrder === x.questionOrder ? "true" : undefined} aria-label={`Question ${x.questionOrder}: ${statusChip(x)}`} onClick={() => go(x.questionOrder)} data-review-cell={s}>
                {x.questionOrder}
              </button>
            </li>
          );
        })}
      </ol>
      <p className={a.srOnly} aria-live="polite">
        {`Showing ${list.length} ${list.length === 1 ? "question" : "questions"}`}
      </p>

      {!q || !st ? (
        <p className={a.note}>No questions in this view.</p>
      ) : (
        <article className={a.player} data-review-card={st} aria-labelledby="review-q">
          <h3 id="review-q" ref={head} tabIndex={-1} className={a.stat}>
            <b>{`Q ${q.questionOrder}`}</b>
            <span>{[q.sectionName, q.topicName].filter(Boolean).join(" · ")}</span>
            <span data-status-chip={st}>{statusChip(q)}</span>
            {q.timeSpentSeconds !== undefined && q.timeSpentSeconds > 0 && (
              <span data-time-spent="">
                Your time <b>{fmtClock(q.timeSpentSeconds)}</b>
              </span>
            )}
            {q.isMarked && (
              <span className={a.marked} data-marked="">
                Marked
              </span>
            )}
          </h3>
          {q.passage && passages[q.passage.group] && (
            <PassageReview group={q.passage.group} passage={passages[q.passage.group]} members={questions.filter((x) => x.passage?.group === q.passage!.group)} current={q.questionOrder} onGo={go} />
          )}
          <QuestionStem text={q.questionText} order={q.questionOrder} imageUrl={q.questionImageUrl} tag={<PastPaperTag tag={q.pyqTag} />} compact />
          <AnswerOptions name={`rq-${q.questionOrder}`} options={q.options} mode="review" selected={q.selectedOption} correctKey={q.correctOption} legend={`Options of question ${q.questionOrder}`} />
          {q.correctOption === null && <AnswerKeyUnavailableNotice />}
          <AnswerFeedback
            verdict={VERDICT[st]}
            note={st === "wrong" ? "saved to your Mistake Vault" : null}
            explanation={q.explanation}
            learn={q.learningSlug ? { href: learnHref(q.learningSlug, q.learningHref), topic: q.topicName } : null}
          >
            {q.questionId && memoryLockEnabled && <AddToMemoryLockButton key={`ml-${q.questionId}`} questionId={q.questionId} className={a.quiet} />}
            {q.questionId && <ReportQuestionButton key={`rp-${q.questionId}`} questionId={q.questionId} questionVersionId={q.questionVersionId ?? null} className={a.quiet} />}
          </AnswerFeedback>
          {q.correction && <CorrectedVersion correction={q.correction} />}
        </article>
      )}

      <PlayerBar>
        <BarButton kind="secondary" onClick={() => prev && go(prev.questionOrder)} disabled={!prev} data="review-prev">
          {`Previous${NAV[filter]}`}
        </BarButton>
        <BarButton kind="primary" onClick={() => next && go(next.questionOrder)} disabled={!next} data="review-next">
          {`Next${NAV[filter]}`}
        </BarButton>
      </PlayerBar>
    </section>
  );
}
