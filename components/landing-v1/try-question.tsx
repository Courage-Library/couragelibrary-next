"use client";

import { useState } from "react";
import Link from "next/link";

/**
 * LANDING-2 §2.4 "Try a question" — the ONE client island of the landing. It receives the owner-curated public sample
 * questions (already checked on the server by lib/landing/public-stats.server.ts) and reveals the answer in the
 * browser: no request, no attempt row, no auth. The page hides this section when the list is empty.
 * Result is told in TEXT ("Right answer." / "Not quite.", "Correct" / "Your answer" labels), never by colour alone;
 * the outcome is announced (aria-live). Options are real buttons (keyboard + 48 px targets).
 */
export interface TryQuestionItem {
  id: string;
  text: string;
  options: Array<{ key: string; text: string }>;
  correct: string;
  explanation: string;
  topic: { name: string; learnHref: string };
  subject: string;
}

export interface TryQuestionCopy {
  exam: string;
  subjects: Record<string, string>;
  optionsLabel: string;
  correct: string;
  yourAnswer: string;
  right: string;
  wrong: string;
  explanation: string;
  learn: string;
  next: string;
}

/** onAnswer (EXPO-1 /expo scene 2 only; the landing passes none): called once with the chosen key and the question */
export function TryQuestion({ items, t, onAnswer }: { items: TryQuestionItem[]; t: TryQuestionCopy; onAnswer?: (key: string, item: TryQuestionItem) => void }) {
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const q = items[index % items.length];
  if (!q) return null;
  const subject = t.subjects[q.subject];
  const answered = chosen !== null;
  return (
    <div className="lp-qcard" lang="en" data-try-question={q.id}>
      <p className="lp-qmeta">
        <span className="lp-tag lp-tag--n">{subject ? `${t.exam} · ${subject}` : t.exam}</span>
        <span className="lp-tag lp-tag--n">{q.topic.name}</span>
      </p>
      <p className="lp-qtxt" id={`lp-q-${q.id}`}>
        {q.text}
      </p>
      <ul className="lp-opts" role="list" aria-labelledby={`lp-q-${q.id}`} aria-describedby="lp-q-hint">
        {q.options.map((o) => {
          const isCorrect = answered && o.key === q.correct;
          const isMine = answered && o.key === chosen && o.key !== q.correct;
          return (
            <li key={o.key}>
              <button
                type="button"
                className={isCorrect ? "lp-op lp-op--c" : isMine ? "lp-op lp-op--y" : "lp-op"}
                onClick={() => {
                  if (answered) return;
                  setChosen(o.key);
                  onAnswer?.(o.key, q);
                }}
                aria-pressed={chosen === o.key}
                aria-disabled={answered && chosen !== o.key ? true : undefined}
                data-option={o.key}
              >
                <i aria-hidden="true">{o.key}</i>
                <span className="lp-op__t">{o.text}</span>
                {isCorrect && <em className="lp-op__l">{t.correct}</em>}
                {isMine && <em className="lp-op__l">{t.yourAnswer}</em>}
              </button>
            </li>
          );
        })}
      </ul>
      <p id="lp-q-hint" className="lp-sr">
        {t.optionsLabel}
      </p>
      <div aria-live="polite" className="lp-qres">
        {answered && (
          <>
            <p className={chosen === q.correct ? "lp-qverdict lp-qverdict--ok" : "lp-qverdict"} data-try-verdict={chosen === q.correct ? "right" : "wrong"}>
              {chosen === q.correct ? t.right : t.wrong}
            </p>
            <div className="lp-exp">
              <b>{t.explanation}</b>
              <p>{q.explanation}</p>
            </div>
            <div className="lp-qnext">
              <Link className="lp-pill lp-pill--pri lp-pill--sm" href={q.topic.learnHref} data-try-learn="">
                {`${t.learn}: ${q.topic.name}`}
              </Link>
              {items.length > 1 && (
                <button
                  type="button"
                  className="lp-pill lp-pill--o lp-pill--sm"
                  onClick={() => {
                    setChosen(null);
                    setIndex((i) => (i + 1) % items.length);
                  }}
                  data-try-next=""
                >
                  {t.next}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
