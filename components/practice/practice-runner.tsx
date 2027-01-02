"use client";

/**
 * F2 practice runner. The questions arrive WITHOUT keys or explanations (lib/practice/engine PracticeQuestion); each
 * answer is checked on the server (checkPracticeAnswerAction → fn_check_practice_answer), which returns that one
 * question's result + explanation. Rules: one primary action per screen (R4) — "Check answer", then "Next question";
 * progress always visible (R5); result shown by text + icon, never colour alone; feedback about the task (R3); UI in
 * English, question content in the chosen language with an EN/HI toggle only when the other version exists (R9).
 * F5: the same runner reviews Memory Lock items (`memoryLock` prop): each answer goes to checkMemoryLockAnswerAction
 * (fn_memory_lock_answer: check + record + reschedule in one transaction) and the result shows the next due date
 * ("Back in 3 days"); `canAddToMemoryLock` shows the quiet "Add to Memory Lock" action after a topic-practice answer.
 * PASSAGE-GROUPS P2b (mockup "P2b · Practice", approved 29 Dec 2026): a question of a reading / cloze set shows its passage
 * — in topic practice beside the question from 1280 px (the passage column) and above it below that ("Go to question ↓"),
 * with the set strip (1–n: right / wrong / current); in Memory Lock folded above the question ("Show the passage").
 * The passage text arrives once per set (`passages`, opaque group keys); the question only names its group (P3-05).
 * UI-3 (approved mockup "Courage UI v1 · Practice, result & review", owner D1–D10, 1 Jan 2027): the question, options and
 * feedback are THE shared answer player (components/student/answer); a progress strip of right / wrong / skipped; Skip
 * in topic practice (D9: the same check with no option — the server records it and saves it to the Mistake Vault);
 * a quiet per-question clock; the summary = one big number, the mistakes (each one tap back to its answered question),
 * Done + "N more". No coins, no streak claim, no pace comparison and no topic rail here (D2, D3, D7: no data yet).
 */
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { cn } from "@/components/ui/cn";
import { PRACTICE_PLAYER_COPY, PRACTICE_RUNNER_COPY } from "@/content/practice";
import { PRACTICE_SET_COPY as SC } from "@/content/practice-sets";
import type { ContentLanguage, PracticeMode, PracticeQuestion } from "@/lib/practice/engine";
import { checkPracticeAnswerAction, type CheckAnswerResult } from "@/app/(site)/practice/actions";
import { checkMemoryLockAnswerAction } from "@/app/(site)/memory-lock/actions";
import { MEMORY_LOCK } from "@/content/memory-lock";
import { AddToMemoryLockButton } from "@/components/memory-lock/add-to-memory-lock-button";
import { ReportQuestionButton } from "./report-question-button";
import { PassageBlock } from "@/components/assessment/passage-block";
import { PassageFold } from "@/components/assessment/passage-fold";
import { passageRangeLabel, type PassageInfo } from "@/lib/assessment/passage-groups";
import { PastPaperTag } from "@/components/questions/past-paper-tag";
import { QuestionStem } from "@/components/student/answer/question-stem";
import { AnswerOptions } from "@/components/student/answer/answer-options";
import { AnswerFeedback } from "@/components/student/answer/answer-feedback";
import { ProgressDots, type DotState } from "@/components/student/answer/progress-dots";
import { BarButton, PlayerBar } from "@/components/student/answer/player-bar";
import { FinishScreen } from "@/components/student/finish-screen";
import { Row, RowList, SectionHead } from "@/components/student/row-list";
import a from "@/components/student/answer/player.module.css";

const C = PRACTICE_RUNNER_COPY;
const P = PRACTICE_PLAYER_COPY;
/** a question the server will not check (gone, in an open mock, reserved): Skip moves on without asking it again */
const GONE = new Set(["NOT_FOUND", "RESERVED_FOR_MOCK", "IN_OPEN_ATTEMPT"]);

type Checked = Extract<CheckAnswerResult, { ok: true }> & { backIn?: string };

/** the quiet per-question clock (pace awareness, not pressure): m:ss since the question appeared */
function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [since]);
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <span aria-hidden="true" data-question-clock="">
      {`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`}
    </span>
  );
}

export function PracticeRunner(props: {
  setId: string;
  mode: PracticeMode;
  title: string;
  questions: PracticeQuestion[];
  /** PASSAGE-GROUPS P2b: each set's passage once, by the opaque group key the questions carry */
  passages?: Record<string, PassageInfo>;
  topicNames: Record<string, string>;
  articles: Record<string, string>;
  againHref: string;
  nextTopicHref: string | null;
  chooseHref: string;
  /** F5: review Memory Lock items (session id = idempotency key per answer) */
  memoryLock?: { sessionId: string; endHref: string };
  canAddToMemoryLock?: boolean;
}) {
  const { questions } = props;
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<Record<string, string | null>>({});
  const [results, setResults] = useState<Record<string, Checked>>({});
  const [lang, setLang] = useState<Record<string, ContentLanguage>>({});
  const [error, setError] = useState<{ text: string; code: string } | null>(null);
  const [finished, setFinished] = useState(false);
  const [pending, start] = useTransition();
  const shownAt = useRef<number>(Date.now());

  const q = questions[index];
  const result = q ? results[q.questionId] : undefined;

  const view = useMemo(() => {
    if (!q) return null;
    const want = lang[q.questionId] ?? q.language;
    const alt = q.alternates.find((a) => a.language === want);
    return alt ? { versionId: alt.versionId, text: alt.text, imageUrl: alt.imageUrl, options: alt.options, language: alt.language } : { versionId: q.versionId, text: q.text, imageUrl: q.imageUrl, options: q.options, language: q.language };
  }, [q, lang]);

  const dot = (x: PracticeQuestion): DotState => {
    const r = results[x.questionId];
    return !r ? "open" : r.isCorrect ? "right" : selected[x.questionId] == null ? "skipped" : "wrong";
  };
  const correct = questions.filter((x) => results[x.questionId]?.isCorrect).length;

  if (finished || !q || !view) {
    if (props.memoryLock) {
      return (
        <div data-practice-end="" data-memory-lock-end="">
          <FinishScreen meta={MEMORY_LOCK.done} value={correct} valueLabel={P.valueLabel(questions.length)} primary={{ href: props.memoryLock.endHref, label: MEMORY_LOCK.back }} headingLevel={2} />
        </div>
      );
    }
    const misses = questions.map((x, i) => ({ x, i, r: results[x.questionId] })).filter(({ r }) => !r?.isCorrect);
    const saved = misses.filter(({ r }) => r?.savedToMistakes).length;
    return (
      <div data-practice-end="">
        <FinishScreen
          meta={P.meta(props.title)}
          value={correct}
          valueLabel={P.valueLabel(questions.length)}
          list={
            misses.length ? (
              <>
                {saved > 0 && <p className={a.note}>{P.vaultCount(saved)}</p>}
                <SectionHead title={P.mistakes} />
                <RowList label={P.mistakes}>
                  {misses.map(({ x, i, r }) => {
                    const topic = x.topicId ? props.topicNames[x.topicId] : null;
                    const mine = selected[x.questionId] ?? null;
                    return (
                      <Row
                        key={x.questionId}
                        title={`Q${i + 1}${topic ? ` · ${topic}` : ""}`}
                        meta={!r ? P.notAnswered : mine === null ? P.skipped(r.correctKey) : P.picked(mine, r.correctKey)}
                        end={
                          r ? (
                            <button
                              type="button"
                              className={a.lnk}
                              onClick={() => {
                                setFinished(false);
                                setIndex(i);
                              }}
                              data-review-question={i + 1}
                            >
                              {P.review}
                            </button>
                          ) : null
                        }
                      />
                    );
                  })}
                </RowList>
              </>
            ) : null
          }
          primary={{ href: props.againHref, label: P.more(questions.length) }}
          secondary={{ href: props.chooseHref, label: P.done }}
          headingLevel={2}
        />
      </div>
    );
  }

  const ask = (choice: string | null) => {
    setError(null);
    start(async () => {
      const timeMs = Date.now() - shownAt.current;
      const r = props.memoryLock
        ? await checkMemoryLockAnswerAction({ versionId: view.versionId, selected: choice, timeMs, sessionId: props.memoryLock.sessionId }).catch(() => ({ ok: false as const, code: "FAILED" as const }))
        : await checkPracticeAnswerAction({ versionId: view.versionId, selected: choice, timeMs, setId: props.setId, mode: props.mode }).catch(() => ({ ok: false as const, code: "FAILED" as const }));
      if (r.ok) {
        setSelected((m) => ({ ...m, [q.questionId]: choice }));
        setResults((m) => ({ ...m, [q.questionId]: r }));
      } else setError({ text: C.errors[r.code] ?? MEMORY_LOCK.errors[r.code] ?? C.errors.FAILED, code: r.code });
    });
  };
  const next = () => {
    setError(null);
    shownAt.current = Date.now();
    if (index + 1 >= questions.length) setFinished(true);
    else setIndex(index + 1);
  };
  const check = () => {
    const choice = selected[q.questionId] ?? null;
    if (choice === null) setError({ text: C.unanswered, code: "UNANSWERED" });
    else ask(choice);
  };
  const skip = () => (error && GONE.has(error.code) ? next() : ask(null));

  const article = q.topicId ? props.articles[q.topicId] : undefined;
  const isLast = index + 1 >= questions.length;
  const passage = q.passage ? props.passages?.[q.passage.group] : undefined;
  const setView = Boolean(passage && q.passage && !props.memoryLock); // Memory Lock: one question, the passage folded
  const members = q.passage ? questions.map((x, i) => ({ x, order: i + 1 })).filter(({ x }) => x.passage?.group === q.passage?.group) : [];
  const range = passageRangeLabel(members.map((m) => m.order));
  const picked = selected[q.questionId] ?? null;
  const verdict = !result ? null : result.isCorrect ? "right" : picked === null ? "skipped" : "wrong";

  const renderSetStrip = () => (
    <div className="flex flex-wrap items-center gap-3" data-set-strip="">
      <span className="rounded-badge bg-primary-50 px-2 py-0.5 text-body-sm font-semibold text-primary-700">{SC.setPill(q.passage?.position ?? 1, q.passage?.count ?? members.length)}</span>
      <ol aria-label={SC.setStrip} className="flex flex-wrap gap-1.5">
        {members.map(({ x }, k) => {
          const r = results[x.questionId];
          const current = x.questionId === q.questionId;
          return (
            <li
              key={x.questionId}
              aria-current={current ? "step" : undefined}
              data-set-step={r ? (r.isCorrect ? "correct" : "incorrect") : current ? "current" : "open"}
              className={cn(
                "grid size-7 place-items-center rounded-lg border text-caption font-semibold tabular-nums",
                r ? (r.isCorrect ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800") : current ? "border-primary-600 text-primary-700 shadow-[inset_0_-2px_0_currentColor]" : "border-line text-fg-secondary",
              )}
            >
              {k + 1}
              <span className="sr-only">{r ? ` ${r.isCorrect ? C.correct : C.incorrect}` : current ? ` ${SC.setCurrent}` : ""}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );

  const card = (
    <div className={a.player}>
      {setView && renderSetStrip()}
      {props.memoryLock && passage && <PassageFold passage={passage} />}
      {q.alternates.length > 0 && (
        <div role="group" aria-label={C.language} className="flex gap-2">
          {(["en", "hi"] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={view.language === l}
              disabled={Boolean(result)}
              onClick={() => setLang((m) => ({ ...m, [q.questionId]: l }))}
              className={cn("focus-ring min-h-12 rounded-control border px-4 text-body-sm font-medium", view.language === l ? "border-2 border-primary-600 bg-primary-50 text-fg" : "border-line-control bg-surface text-fg")}
            >
              {l === "en" ? C.english : C.hindi}
            </button>
          ))}
        </div>
      )}
      <QuestionStem text={view.text} order={index + 1} language={view.language} imageUrl={view.imageUrl} tag={<PastPaperTag tag={q.pyqTag} />} eager />
      <AnswerOptions
        name={`q-${q.questionId}`}
        options={view.options}
        mode={result ? "checked" : "choose"}
        selected={picked}
        correctKey={result?.correctKey ?? null}
        onSelect={(k) => setSelected((m) => ({ ...m, [q.questionId]: k }))}
        disabled={pending}
        language={view.language}
        legend={C.progress(index + 1, questions.length)}
      />

      {error && (
        <p className={a.alert} role="alert">
          {error.text}
        </p>
      )}

      {result && verdict && (
        <div data-practice-result={result.isCorrect ? "correct" : "incorrect"}>
          <AnswerFeedback
            verdict={verdict}
            note={!result.isCorrect && result.savedToMistakes && !result.backIn ? P.savedToVault : null}
            explanation={result.explanation}
            emptyExplanation={C.noExplanation}
            strongNote={result.backIn ?? null}
            learn={article ? { href: article, topic: q.topicId ? props.topicNames[q.topicId] ?? null : null } : null}
            live
          >
            <ReportQuestionButton questionId={q.questionId} questionVersionId={view.versionId} className={a.quiet} />
            {props.canAddToMemoryLock && !props.memoryLock && <AddToMemoryLockButton questionId={q.questionId} className={a.quiet} />}
          </AnswerFeedback>
        </div>
      )}
    </div>
  );

  return (
    <div className={a.player} data-practice-question={index + 1}>
      {/* REVIEW-STUDENT-FIXPACK F18: the question number once (left); the right shows the running score (+ the clock) */}
      <div data-practice-progress="">
        <p className={a.meta}>
          <span>{C.progress(index + 1, questions.length)}</span>
          <span>
            <span data-practice-score="">{C.scoreSoFar(correct)}</span>
            {!result && (
              <>
                {" · "}
                <Clock key={q.questionId} since={shownAt.current} />
              </>
            )}
          </span>
        </p>
        <ProgressDots states={questions.map((x) => dot(x))} current={index} />
      </div>
      {setView && passage ? (
        // ROUTE-JS-BUDGET (owner 29 Dec): only classes main already ships. Below 1280 px the column is hidden, so its
        // sticky / scroll classes act at 1280+ only; column-gap acts in the grid only (the phone column uses row-gap 16).
        <div className="flex flex-col gap-y-4 gap-x-6 xl:grid xl:grid-cols-2" data-practice-set="">
          <div className="hidden self-start sticky top-4 overflow-y-auto rounded-card border border-line bg-surface-sunken p-5 xl:block" style={{ maxHeight: "calc(100vh - 6rem)" }} data-passage-column="">
            <PassageBlock key={q.passage?.group} passage={passage} range={range} variant="column" />
          </div>
          <div className="rounded-card border border-line bg-surface-sunken p-4 xl:hidden">
            <PassageBlock key={q.passage?.group} passage={passage} range={range} variant="inline" />
          </div>
          <div>{card}</div>
        </div>
      ) : (
        card
      )}

      {/* ONE primary action (R4) */}
      <PlayerBar sticky>
        {result ? (
          <BarButton kind="primary" onClick={next} data="next">
            {isLast ? C.finish : C.next}
          </BarButton>
        ) : (
          <>
            {!props.memoryLock && (
              <BarButton kind="secondary" onClick={skip} disabled={pending} data="skip">
                {P.skip}
              </BarButton>
            )}
            <BarButton kind="primary" onClick={check} disabled={pending} data="check">
              {pending ? C.checking : C.check}
            </BarButton>
          </>
        )}
      </PlayerBar>
    </div>
  );
}
