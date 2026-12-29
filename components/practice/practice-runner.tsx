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
 */
import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { BookOpen, CheckCircle2, XCircle } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/progress";
import { PillButton, PillLink } from "@/components/ui/pill-button";
import { cn } from "@/components/ui/cn";
import { PRACTICE_COPY } from "@/content/practice";
import { PRACTICE_SET_COPY as SC } from "@/content/practice-sets";
import { PastPaperTag } from "@/components/questions/past-paper-tag";
import { takeaways, type ContentLanguage, type PracticeMode, type PracticeQuestion } from "@/lib/practice/engine";
import { checkPracticeAnswerAction, type CheckAnswerResult } from "@/app/(site)/practice/actions";
import { checkMemoryLockAnswerAction } from "@/app/(site)/memory-lock/actions";
import { MEMORY_LOCK } from "@/content/memory-lock";
import { AddToMemoryLockButton } from "@/components/memory-lock/add-to-memory-lock-button";
import { EnlargeImageButton, QuestionImage } from "@/components/questions/question-image";
import { figureAlt, optionImageAlt } from "@/lib/images/question-image";
import { ReportQuestionButton } from "./report-question-button";
import { UnderlineText } from "@/components/questions/underline-text";
import { PassageBlock } from "@/components/assessment/passage-block";
import { PassageFold } from "@/components/assessment/passage-fold";
import { passageRangeLabel, type PassageInfo } from "@/lib/assessment/passage-groups";

const C = PRACTICE_COPY.runner;
const E = PRACTICE_COPY.end;

type Checked = Extract<CheckAnswerResult, { ok: true }> & { backIn?: string };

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
  const [error, setError] = useState<string | null>(null);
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

  if ((finished || !q || !view) && props.memoryLock) {
    const correct = questions.filter((x) => results[x.questionId]?.isCorrect).length;
    return (
      <Card className="flex flex-col gap-4" data-practice-end="" data-memory-lock-end="">
        <h2 className="text-h2 font-bold text-fg">{MEMORY_LOCK.done}</h2>
        <p className="text-body-lg font-semibold text-fg">{E.score(correct, questions.length)}</p>
        <div>
          <PillLink href={props.memoryLock.endHref} variant="primary">
            {MEMORY_LOCK.back}
          </PillLink>
        </div>
      </Card>
    );
  }
  if (finished || !q || !view) {
    const rows = questions.map((x) => ({ questionId: x.questionId, topicName: x.topicId ? props.topicNames[x.topicId] ?? null : null, isCorrect: results[x.questionId]?.isCorrect ?? false, answered: Boolean(results[x.questionId]) && selected[x.questionId] != null }));
    const correct = rows.filter((r) => r.isCorrect).length;
    return (
      <Card className="flex flex-col gap-4" data-practice-end="">
        <h2 className="text-h2 font-bold text-fg">{E.title}</h2>
        <p className="text-body-lg font-semibold text-fg">{E.score(correct, questions.length)}</p>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-fg-secondary">
          {takeaways(rows).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <PillLink href={props.againHref} variant="primary">
            {E.again}
          </PillLink>
          {props.nextTopicHref ? (
            <ButtonLink href={props.nextTopicHref} variant="secondary" size="lg" className="min-h-12">
              {E.nextTopic}
            </ButtonLink>
          ) : (
            <ButtonLink href={props.chooseHref} variant="secondary" size="lg" className="min-h-12">
              {E.allTopics}
            </ButtonLink>
          )}
        </div>
      </Card>
    );
  }

  const check = () => {
    setError(null);
    const choice = selected[q.questionId] ?? null;
    if (choice === null) {
      setError(C.unanswered);
      return;
    }
    start(async () => {
      const timeMs = Date.now() - shownAt.current;
      const r = props.memoryLock
        ? await checkMemoryLockAnswerAction({ versionId: view.versionId, selected: choice, timeMs, sessionId: props.memoryLock.sessionId }).catch(() => ({ ok: false as const, code: "FAILED" as const }))
        : await checkPracticeAnswerAction({ versionId: view.versionId, selected: choice, timeMs, setId: props.setId, mode: props.mode }).catch(() => ({ ok: false as const, code: "FAILED" as const }));
      if (r.ok) setResults((m) => ({ ...m, [q.questionId]: r }));
      else setError(C.errors[r.code] ?? MEMORY_LOCK.errors[r.code] ?? C.errors.FAILED);
    });
  };
  const next = () => {
    setError(null);
    shownAt.current = Date.now();
    if (index + 1 >= questions.length) setFinished(true);
    else setIndex(index + 1);
  };
  const article = q.topicId ? props.articles[q.topicId] : undefined;
  const isLast = index + 1 >= questions.length;
  const passage = q.passage ? props.passages?.[q.passage.group] : undefined;
  const setView = Boolean(passage && q.passage && !props.memoryLock); // Memory Lock: one question, the passage folded
  const members = q.passage ? questions.map((x, i) => ({ x, order: i + 1 })).filter(({ x }) => x.passage?.group === q.passage?.group) : [];
  const range = passageRangeLabel(members.map((m) => m.order));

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
    <Card className="flex flex-col gap-4">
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
      <PastPaperTag tag={q.pyqTag} />
      <p className="whitespace-pre-line text-body-lg text-fg" lang={view.language}>
        <UnderlineText text={view.text} />
      </p>
      <QuestionImage key={view.imageUrl ?? "none"} src={view.imageUrl} alt={figureAlt(index + 1)} eager />
      <fieldset className="flex flex-col gap-2" disabled={Boolean(result) || pending}>
        <legend className="sr-only">{C.progress(index + 1, questions.length)}</legend>
        {view.options.map((o) => {
          const chosen = selected[q.questionId] === o.key;
          const isKey = result?.correctKey === o.key;
          return (
            <div key={o.key} className="relative">
            <label
              className={cn(
                "flex min-h-12 cursor-pointer items-center gap-3 rounded-control border px-4 py-3 text-body has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus",
                o.imageUrl && "pr-16",
                result && isKey ? "border-2 border-success-600 bg-success-50" : result && chosen ? "border-2 border-danger-300 bg-danger-50" : chosen ? "border-2 border-primary-600 bg-primary-50" : "border-line-control bg-surface",
              )}
            >
              <input type="radio" className="sr-only" name={`q-${q.questionId}`} value={o.key} checked={chosen} onChange={() => setSelected((m) => ({ ...m, [q.questionId]: o.key }))} />
              <span className="font-semibold text-fg">{o.key}.</span>
              <span className="min-w-0 flex-1 space-y-2 text-fg" lang={view.language}>
                <QuestionImage key={o.imageUrl ?? "none"} src={o.imageUrl} alt={optionImageAlt(o.key)} kind="option" zoom={false} eager />
                {o.text && <span className="block"><UnderlineText text={o.text} /></span>}
              </span>
              {result && isKey && <CheckCircle2 aria-label={C.correct} className={cn("size-5 shrink-0 text-success-700", o.imageUrl && "absolute right-5 top-4")} />}
              {result && chosen && !isKey && <XCircle aria-label={C.incorrect} className={cn("size-5 shrink-0 text-danger-700", o.imageUrl && "absolute right-5 top-4")} />}
            </label>
            {/* next to the label: enlarging never chooses the option */}
            <EnlargeImageButton src={o.imageUrl} alt={optionImageAlt(o.key)} className="absolute bottom-2 right-2" />
            </div>
          );
        })}
      </fieldset>

      {error && (
        <Alert tone="warning" live>
          {error}
        </Alert>
      )}

      {result && (
        <div className="flex flex-col gap-2 rounded-control border border-line bg-surface-sunken p-4" data-practice-result={result.isCorrect ? "correct" : "incorrect"}>
          <p className="flex items-center gap-2 text-body font-semibold text-fg" role="status">
            {result.isCorrect ? <CheckCircle2 aria-hidden="true" className="size-5 text-success-700" /> : <XCircle aria-hidden="true" className="size-5 text-danger-700" />}
            {result.isCorrect ? C.correct : C.incorrect}
            <span className="font-normal text-fg-secondary">· {C.correctAnswer(result.correctKey)}</span>
          </p>
          {/* R13 (#84): a wrong answer → a prominent "Here's why" at reading size and full-contrast text */}
          <h3 className={result.isCorrect ? "text-body-sm font-semibold text-fg" : "text-body-lg font-semibold text-fg"}>{result.isCorrect ? C.explanation : C.heresWhy}</h3>
          <p className="whitespace-pre-line text-body leading-[1.6] text-fg"><UnderlineText text={result.explanation ?? C.noExplanation} /></p>
          {result.backIn ? (
            <p className="text-body font-semibold text-fg" data-memory-lock-back-in="">
              {result.backIn}
            </p>
          ) : (
            !result.isCorrect && result.savedToMistakes && <p className="text-body-sm text-fg-secondary">{C.savedToDrills}</p>
          )}
          {article && (
            <Link href={article} className="focus-ring inline-flex min-h-12 items-center gap-2 text-body-sm font-medium text-link underline underline-offset-2">
              <BookOpen aria-hidden="true" className="size-4" />
              {C.learnMore}
            </Link>
          )}
        </div>
      )}

      {/* ONE primary action (R4) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <ReportQuestionButton questionId={q.questionId} questionVersionId={view.versionId} />
          {props.canAddToMemoryLock && !props.memoryLock && result && <AddToMemoryLockButton questionId={q.questionId} />}
        </div>
        {result ? (
          <PillButton variant="primary" onClick={next}>
            {isLast ? C.finish : C.next}
          </PillButton>
        ) : (
          <PillButton variant="primary" onClick={check} disabled={pending}>
            {pending ? C.checking : C.check}
          </PillButton>
        )}
      </div>
    </Card>
  );

  return (
    <div className="flex flex-col gap-4" data-practice-question={index + 1}>
      {/* REVIEW-STUDENT-FIXPACK F18: the question number once (left); the right shows the running score */}
      <div className="flex flex-col gap-1.5" data-practice-progress="">
        <div className="flex items-baseline justify-between gap-2 text-body-sm">
          <span className="font-medium text-fg">{C.progress(index + 1, questions.length)}</span>
          <span className="tabular-nums text-fg-secondary" data-practice-score="">{C.scoreSoFar(questions.filter((x) => results[x.questionId]?.isCorrect).length)}</span>
        </div>
        <ProgressBar label={C.progress(index + 1, questions.length)} hideLabel showValue={false} value={index + 1} max={questions.length} valueText={C.progress(index + 1, questions.length)} />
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
    </div>
  );
}
