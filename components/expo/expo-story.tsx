"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { EXPO_COPY as C } from "@/content/expo/copy";
import { TryQuestion, type TryQuestionCopy, type TryQuestionItem } from "@/components/landing-v1/try-question";
import type { ExpoFeedbackMode } from "@/lib/expo/config";
import { FeedbackForm } from "@/components/expo/feedback-form";

/**
 * EXPO-1 "Courage Story" — 8 scenes, one per screen. Every scene is in the markup (inactive ones `hidden`), so a
 * crawler-free, script-light first paint shows scene 1 at once. Motion is CSS keyframes that run FROM a hidden state TO
 * the element's normal state, restarted when a scene becomes visible; prefers-reduced-motion removes every animation,
 * so the end state is what shows. Count-ups render their final value on the server and only animate on the client
 * when motion is allowed. No audio, no analytics. Scene 8: the FEEDBACK-1 form (server action) or the fallback link.
 */
export interface ExpoLeaderRow {
  rank: number;
  name: string;
  score: number;
  maxScore: number;
}

export interface ExpoStoryProps {
  samples: TryQuestionItem[];
  tryCopy: TryQuestionCopy;
  challengeHref: string;
  leaderboard: ExpoLeaderRow[];
  leaderboardHref: string | null;
  feedback: ExpoFeedbackMode;
  shareHref: string;
  /** ?ref, already checked on the server; kept in memory for the feedback submit only */
  refCode: string | null;
}

const TOTAL = 8;
const CHALLENGE = 6;
const FEEDBACK = 7;

type Answer = { key: string; item: TryQuestionItem };

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

const fmt = (n: number, decimals: number) => n.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

function CountUp({ value, decimals, suffix, run }: { value: number; decimals: number; suffix: string; run: boolean }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (!run) {
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 1400);
      setShown(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [run, value]);
  return (
    <>
      <span aria-hidden="true">{fmt(shown, decimals) + suffix}</span>
      <span className="xp-sr">{fmt(value, decimals) + suffix}</span>
    </>
  );
}

export function ExpoStory(props: ExpoStoryProps) {
  const { samples, tryCopy, challengeHref, leaderboard, leaderboardHref, feedback, shareHref, refCode } = props;
  const [idx, setIdx] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const reduced = useReducedMotion();
  const moved = useRef(false);
  const headings = useRef<Array<HTMLHeadingElement | null>>([]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const go = useCallback((n: number) => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    moved.current = true;
    setIdx(Math.max(0, Math.min(TOTAL - 1, n)));
  }, []);
  const next = useCallback(() => setIdx((i) => { moved.current = true; return Math.min(TOTAL - 1, i + 1); }), []);
  const prev = useCallback(() => setIdx((i) => { moved.current = true; return Math.max(0, i - 1); }), []);

  // focus the new scene's heading (not on first paint) and bring the story top into view
  useEffect(() => {
    if (!moved.current) return;
    const h = headings.current[idx];
    h?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  }, [idx, reduced]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev]);

  useEffect(() => () => { if (advanceTimer.current) clearTimeout(advanceTimer.current); }, []);

  const onAnswer = (key: string, item: TryQuestionItem) => {
    setAnswer({ key, item });
    advanceTimer.current = setTimeout(() => go(2), reduced ? 600 : 1400);
  };

  const skipTarget = idx < CHALLENGE ? CHALLENGE : FEEDBACK;
  const h = (i: number) => (el: HTMLHeadingElement | null) => { headings.current[i] = el; };
  const scene = (i: number) => ({ hidden: idx !== i, "data-scene": i + 1, "aria-labelledby": `xp-h${i + 1}`, className: `xp-scene xp-scene--${i + 1}` });

  return (
    <div
      className="xp"
      lang="en"
      data-expo-story=""
      data-dark={idx === 4 ? "" : undefined}
      onTouchStart={(e) => { const t = e.touches[0]; touch.current = t ? { x: t.clientX, y: t.clientY } : null; }}
      onTouchEnd={(e) => {
        const s = touch.current;
        const t = e.changedTouches[0];
        touch.current = null;
        if (!s || !t) return;
        const dx = t.clientX - s.x;
        if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(t.clientY - s.y)) (dx < 0 ? next : prev)();
      }}
    >
      <div className="xp-top">
        <ol className="xp-progress" aria-label={C.progressLabel(idx + 1, TOTAL)}>
          {Array.from({ length: TOTAL }, (_, i) => (
            <li key={i} className={i < idx ? "is-done" : i === idx ? "is-on" : undefined} aria-current={i === idx ? "step" : undefined}>
              <span className="xp-sr">{C.progressLabel(i + 1, TOTAL)}</span>
            </li>
          ))}
        </ol>
        <div className="xp-top__row">
          {idx > 0 ? (
            <button type="button" className="xp-link" onClick={prev} data-expo-back="">
              {C.back}
            </button>
          ) : (
            <span />
          )}
          {idx < FEEDBACK && (
            <button type="button" className="xp-link" onClick={() => go(skipTarget)} data-expo-skip="">
              {C.skip}
            </button>
          )}
        </div>
      </div>

      {/* 1 — the problem */}
      <section {...scene(0)}>
        <h1 id="xp-h1" ref={h(0)} tabIndex={-1} className="xp-h xp-h--xl">
          <span className="xp-in">{C.s1.h1a}</span>
          <span className="xp-in xp-d1 xp-h__b">{C.s1.h1b}</span>
        </h1>
        <ul className="xp-scores" aria-label={C.s1.cardsLabel}>
          {C.s1.cards.map((c, i) => (
            <li key={c.name} className={`xp-score xp-slide xp-d${i + 2}`}>
              <span>{c.name}</span>
              <b>{c.score}</b>
            </li>
          ))}
        </ul>
        <svg className="xp-flat" viewBox="0 0 300 60" role="img" aria-label={C.s1.chartLabel}>
          <line className="xp-flat__axis" x1="0" y1="58" x2="300" y2="58" />
          <polyline className="xp-flat__line" points="10,34 80,30 150,33 220,31 290,32" pathLength={1} />
        </svg>
        <p className="xp-cap xp-in xp-d5">{C.s1.caption}</p>
        <div className="xp-actions">
          <button type="button" className="xp-btn xp-btn--pri" onClick={next} data-expo-next="1">
            {C.s1.cta}
          </button>
        </div>
      </section>

      {/* 2 — try one real question (the landing's own component and data) */}
      <section {...scene(1)}>
        <h2 id="xp-h2" ref={h(1)} tabIndex={-1} className="xp-h">
          {C.s2.h2}
        </h2>
        {samples.length > 0 ? (
          <>
            <p className="xp-cap">{C.s2.text}</p>
            <div className="lp xp-try" data-expo-try="">
              <TryQuestion items={samples} t={tryCopy} onAnswer={onAnswer} />
            </div>
            <div className="xp-actions">
              <button type="button" className="xp-btn xp-btn--ghost" onClick={() => go(2)}>
                {answer ? C.next : C.s2.skipQuestion}
              </button>
            </div>
          </>
        ) : (
          <div className="xp-card xp-panel xp-in" data-expo-try-panel="">
            <span className="xp-tag">{C.s2.panelTag}</span>
            <h3 className="xp-h3">{C.s2.panelH}</h3>
            <p>{C.s2.panelText}</p>
            <div className="xp-actions">
              <button type="button" className="xp-btn xp-btn--pri" onClick={() => go(CHALLENGE)}>
                {C.s2.panelToChallenge}
              </button>
              <button type="button" className="xp-btn xp-btn--ghost" onClick={next} data-expo-next="2">
                {C.s2.panelContinue}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 3 — a wrong answer becomes a lesson */}
      <section {...scene(2)}>
        <SceneThree answer={answer} headingRef={h(2)} />
        <div className="xp-actions">
          <button type="button" className="xp-btn xp-btn--pri" onClick={next} data-expo-next="3">
            {C.s3.cta}
          </button>
        </div>
      </section>

      {/* 4 — the loop */}
      <section {...scene(3)}>
        <h2 id="xp-h4" ref={h(3)} tabIndex={-1} className="xp-h">
          {C.s4.h2}
        </h2>
        <ol className="xp-loop">
          {C.s4.steps.map((s, i) => (
            <li key={s} className={`xp-loop__s xp-lit xp-d${i + 1}${s === "Mock" ? " is-mock" : ""}${s === "Master" ? " is-master" : ""}`} data-loop-step={s}>
              <i aria-hidden="true">{i + 1}</i>
              <span>{s}</span>
            </li>
          ))}
        </ol>
        <p className="xp-cap xp-in xp-d8">{C.s4.caption}</p>
        <div className="xp-actions">
          <button type="button" className="xp-btn xp-btn--pri" onClick={next} data-expo-next="4">
            {C.s4.cta}
          </button>
        </div>
      </section>

      {/* 5 — AI, used responsibly (dark) */}
      <section {...scene(4)}>
        <h2 id="xp-h5" ref={h(4)} tabIndex={-1} className="xp-h">
          {C.s5.h2}
        </h2>
        <div className="xp-pipe">
          <div className="xp-pipe__draft xp-in">{C.s5.draft}</div>
          <ol className="xp-gates">
            {C.s5.gates.map((g, i) => (
              <li key={g} className={`xp-gate xp-in xp-d${i + 1}`}>
                <span className="xp-tick xp-pop" aria-hidden="true">
                  ✓
                </span>
                {g}
              </li>
            ))}
          </ol>
          <div className="xp-pipe__review xp-in xp-d6">{C.s5.review}</div>
          <div className="xp-pipe__pub xp-in xp-d7" data-expo-published="">
            <b>{C.s5.published}</b>
            <span>{C.s5.publishedNote}</span>
          </div>
        </div>
        <p className="xp-cap xp-in xp-d8">{C.s5.caption}</p>
        <div className="xp-actions">
          <button type="button" className="xp-btn xp-btn--light" onClick={next} data-expo-next="5">
            {C.s5.cta}
          </button>
        </div>
      </section>

      {/* 6 — gamified (pilot numbers, always labelled) */}
      <section {...scene(5)}>
        <h2 id="xp-h6" ref={h(5)} tabIndex={-1} className="xp-h">
          {C.s6.h2}
        </h2>
        <p className="xp-cap">{C.s6.text}</p>
        <p className="xp-tag xp-tag--muted" data-expo-stats-label="">
          {C.s6.label}
        </p>
        <dl className="xp-stats">
          {C.s6.stats.map((s, i) => (
            <div key={s.label} className={`xp-stat xp-in xp-d${i + 1}`}>
              <dt>{s.label}</dt>
              <dd data-expo-stat={s.label}>
                <CountUp value={s.value} decimals={s.decimals} suffix={s.suffix} run={idx === 5 && !reduced} />
              </dd>
            </div>
          ))}
        </dl>
        <p className="xp-note xp-in xp-d6">{C.s6.note}</p>
        <div className="xp-actions">
          <button type="button" className="xp-btn xp-btn--pri" onClick={next} data-expo-next="6">
            {C.s6.cta}
          </button>
        </div>
      </section>

      {/* 7 — the Courage Challenge */}
      <section {...scene(6)}>
        <h2 id="xp-h7" ref={h(6)} tabIndex={-1} className="xp-h xp-h--xl">
          {C.s7.h2}
        </h2>
        <p className="xp-cap">{C.s7.text}</p>
        <div className="xp-card xp-board xp-in xp-d1" data-expo-board={leaderboard.length ? "ranked" : "empty"}>
          <h3 className="xp-h3">{C.s7.boardH}</h3>
          {leaderboard.length ? (
            <>
              <ol>
                {leaderboard.map((r) => (
                  <li key={r.rank}>
                    <i>{r.rank}</i>
                    <span>{r.name}</span>
                    <b>{`${r.score} / ${r.maxScore}`}</b>
                  </li>
                ))}
              </ol>
              {leaderboardHref && (
                <Link className="xp-link" href={leaderboardHref}>
                  {C.s7.boardMore}
                </Link>
              )}
            </>
          ) : (
            <p>{C.s7.boardEmpty}</p>
          )}
        </div>
        <div className="xp-actions">
          <Link className="xp-btn xp-btn--pri" href={challengeHref} data-expo-challenge="">
            {C.s7.start}
          </Link>
          <button type="button" className="xp-btn xp-btn--ghost" onClick={() => go(FEEDBACK)} data-expo-later="">
            {C.s7.later}
          </button>
        </div>
      </section>

      {/* 8 — feedback: the FEEDBACK-1 form when the server says it is ready, else the fallback link */}
      <section {...scene(7)} data-feedback-mode={feedback.kind}>
        <h2 id="xp-h8" ref={h(7)} tabIndex={-1} className="xp-h">
          {C.s8.h2}
        </h2>
        <p className="xp-cap">{C.s8.text}</p>
        {feedback.kind === "form" ? (
          <FeedbackForm active={idx === FEEDBACK} refCode={refCode} />
        ) : feedback.kind === "fallback" ? (
          <div className="xp-actions">
            <a className="xp-btn xp-btn--pri" href={feedback.url} target="_blank" rel="noopener noreferrer" data-expo-feedback-link="">
              {C.s8.send}
            </a>
            <p className="xp-note">{C.s8.sendNote}</p>
          </div>
        ) : (
          <p className="xp-card">{C.s8.noForm}</p>
        )}
        <div className="xp-actions">
          <a className="xp-btn xp-btn--wa" href={shareHref} target="_blank" rel="noopener noreferrer" data-expo-share="">
            {C.s8.share}
          </a>
          <button type="button" className="xp-link" onClick={() => go(0)}>
            {C.s8.restart}
          </button>
        </div>
      </section>
      <p className="xp-sr" aria-live="polite">
        {C.progressLabel(idx + 1, TOTAL)}
      </p>
    </div>
  );
}

function SceneThree({ answer, headingRef }: { answer: Answer | null; headingRef: (el: HTMLHeadingElement | null) => void }) {
  if (!answer) {
    return (
      <>
        <h2 id="xp-h3" ref={headingRef} tabIndex={-1} className="xp-h">
          {C.s3.h2}
        </h2>
        <span className="xp-tag">{C.s3.exampleTag}</span>
        <div className="xp-stack">
          <div className="xp-card xp-ans xp-ans--wrong xp-in xp-d1">
            <small>{C.s3.yourAnswer}</small>
            <b>{C.s3.exampleAnswer}</b>
            <em>{C.s3.wrongTag}</em>
          </div>
          <div className="xp-card xp-in xp-d2">
            <small>{C.s3.explanation}</small>
            <p>{C.s3.exampleExplanation}</p>
          </div>
          <div className="xp-card xp-learn xp-in xp-d3">
            <small>{C.s3.learn}</small>
            <b>{C.s3.exampleTopic}</b>
          </div>
          <Vault />
        </div>
      </>
    );
  }
  const { key, item } = answer;
  const right = key === item.correct;
  const opt = (k: string) => item.options.find((o) => o.key === k);
  const mine = opt(key);
  const correct = opt(item.correct);
  return (
    <>
      <h2 id="xp-h3" ref={headingRef} tabIndex={-1} className="xp-h">
        {right ? C.s3.h2Right : C.s3.h2}
      </h2>
      <div className="xp-stack" data-expo-answer={right ? "right" : "wrong"}>
        <div className={`xp-card xp-ans ${right ? "xp-ans--right" : "xp-ans--wrong"} xp-in xp-d1`}>
          <small>{C.s3.yourAnswer}</small>
          <b>{mine ? `${mine.key}. ${mine.text}` : key}</b>
          <em>{right ? C.s3.rightTag : C.s3.wrongTag}</em>
        </div>
        {!right && correct && (
          <div className="xp-card xp-ans xp-ans--right xp-in xp-d2">
            <small>{C.s3.rightAnswer}</small>
            <b>{`${correct.key}. ${correct.text}`}</b>
          </div>
        )}
        <div className="xp-card xp-in xp-d3">
          <small>{C.s3.explanation}</small>
          <p className="xp-clamp">{item.explanation}</p>
        </div>
        <Link className="xp-card xp-learn xp-in xp-d4" href={item.topic.learnHref}>
          <small>{C.s3.learn}</small>
          <b>{item.topic.name}</b>
        </Link>
        <Vault />
      </div>
    </>
  );
}

function Vault() {
  return (
    <div className="xp-card xp-vault xp-in xp-d5" data-expo-vault="">
      <span className="xp-tag">{C.s3.vaultTag}</span>
      <b>{C.s3.vaultH}</b>
      <p>{C.s3.vaultText}</p>
    </div>
  );
}
