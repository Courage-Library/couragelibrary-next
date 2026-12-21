"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { EXPO_COPY as C, EXPO_SCENES } from "@/content/expo/copy";
import { EXPO_QR_SRC, EXPO_ROLES, EXPO_SUCCESSIVE_LESSON_HREF, type ExpoRoleIcon } from "@/content/expo/roles";
import type { ExpoFeedbackMode } from "@/lib/expo/config";
import { FeedbackForm } from "@/components/expo/feedback-form";
import { CoinIconLarge } from "@/components/coins/coin-large";

/**
 * EXPO-2 /expo story (docs/design/EXPO_V2_SPEC.md) — 10 full-screen scenes, one at a time. Every scene is in the markup
 * (inactive ones `hidden`), so each scene's CSS keyframes restart when it is shown; the keyframes run FROM a hidden or
 * "before" state TO the element's normal state, so with prefers-reduced-motion (every animation off) the complete end
 * state shows. JS only keeps state (scene, the scene 5 answer, the scene 4 clock and scene 7 count text, kiosk timing);
 * every timer is cleared on scene change. Navigation: tap right 30% / left 30%, swipe, arrow keys, the scene's button,
 * Skip (→ scene 10). Kiosk (?mode=kiosk): auto-advance every 8 s, pauses on touch, loops, scene 5 plays a wrong answer,
 * the QR shows. Scene 5 is client-only: no attempt row, no request, no auth. No audio, no analytics.
 */
export interface ExpoFacts {
  /** HINDI-CLAIM-1 (L-11 helper): ≥ 10 published Hindi lessons */
  hindiLive: boolean;
  /** scene 3 chips; `live` is true only for SSC CGL when the live-category read lists it */
  exams: { label: string; live: boolean }[];
  cglLive: boolean;
  memoryLockLive: boolean;
  featured: { outlet: string; date: string | null }[];
  /** from the challenge mock's own row; null = unknown (no length shown) */
  challenge: { questions: number; minutes: number; free: boolean } | null;
}

export interface ExpoStoryProps {
  facts: ExpoFacts;
  kiosk: boolean;
  /** null when EXPO_CHALLENGE_MOCK_ID is unset → the challenge button is hidden */
  challengeHref: string | null;
  feedback: ExpoFeedbackMode;
  shareHref: string;
  /** ?ref, already checked on the server; kept in memory for the feedback submit only */
  refCode: string | null;
}

const LAST = EXPO_SCENES - 1;
const KIOSK_STEP_MS = 8000;
const KIOSK_IDLE_MS = 45000;
const DARK = new Set([0, 3, 6, 8]);
const NO_TAP = "a, button, input, label, select, textarea, form, [data-no-tap]";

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

const pad = (n: number) => String(n).padStart(2, "0");

function Clock({ run }: { run: boolean }) {
  const [t, setT] = useState(3598);
  useEffect(() => {
    setT(3598);
    if (!run) return;
    const id = setInterval(() => setT((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(id);
  }, [run]);
  return <span className="xp-timer">{`${pad(Math.floor(t / 60))}:${pad(t % 60)}`}</span>;
}

function CountUp({ value, run }: { value: number; run: boolean }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (!run) {
      setShown(value);
      return;
    }
    setShown(0);
    const id = setInterval(() => setShown((v) => (v + 5 >= value ? (clearInterval(id), value) : v + 5)), 45);
    return () => clearInterval(id);
  }, [run, value]);
  return (
    <>
      <span aria-hidden="true">{shown.toLocaleString("en-IN")}</span>
      <span className="xp-sr">{value.toLocaleString("en-IN")}</span>
    </>
  );
}

function RoleIcon({ icon }: { icon: ExpoRoleIcon }) {
  const d: Record<ExpoRoleIcon, React.ReactNode> = {
    office: (
      <>
        <path d="M4 20V10l8-6 8 6v10z" />
        <path d="M9 20v-6h6v6" />
      </>
    ),
    shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
    star: <path d="M12 2l3 5 6 1-4 4 1 6-6-3-6 3 1-6-4-4 6-1z" />,
    train: (
      <>
        <rect x="5" y="3" width="14" height="14" rx="3" />
        <path d="M8 21l2-4M16 21l-2-4M5 11h14" />
      </>
    ),
  };
  return (
    <svg className="xp-role__icon" viewBox="0 0 24 24" aria-hidden="true">
      {d[icon]}
    </svg>
  );
}

const STORE_ICON: Record<string, React.ReactNode> = {
  shirt: <path d="M7 4l-4 3 2 4 2-1v10h10V10l2 1 2-4-4-3-3 2h-4z" />,
  notebook: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 7h6M9 11h6" />
    </>
  ),
  pack: (
    <>
      <path d="M4 8h16v10H4z" />
      <path d="M8 8V6h8v2" />
    </>
  ),
};

/** the seven loop nodes on a circle of radius 112 around (145, 145), first at the top */
const RING = C.s2.nodes.map((label, i) => {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / C.s2.nodes.length;
  return { label, left: Math.round(145 + 112 * Math.cos(a)), top: Math.round(145 + 112 * Math.sin(a)) };
});

function Heading({ n, a, b, setRef }: { n: number; a: string; b: string; setRef: (el: HTMLHeadingElement | null) => void }) {
  return (
    <h2 id={`xp-h${n}`} ref={setRef} tabIndex={-1} className="xp-h xp-rise xp-d1">
      {a}
      <br />
      <em>{b}</em>
    </h2>
  );
}

export function ExpoStory({ facts, kiosk, challengeHref, feedback, shareHref, refCode }: ExpoStoryProps) {
  const [idx, setIdx] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const reduced = useReducedMotion();
  const userMoved = useRef(false);
  const headings = useRef<Array<HTMLHeadingElement | null>>([]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const go = useCallback((n: number, byUser = true) => {
    userMoved.current = byUser;
    setIdx(Math.max(0, Math.min(LAST, n)));
  }, []);
  const next = useCallback(() => setIdx((i) => { userMoved.current = true; return Math.min(LAST, i + 1); }), []);
  const prev = useCallback(() => setIdx((i) => { userMoved.current = true; return Math.max(0, i - 1); }), []);

  // a new scene: reset scene 5, focus the heading when the visitor moved (never on first paint or a kiosk step)
  useEffect(() => {
    setAnswer(null);
    if (userMoved.current) headings.current[idx]?.focus({ preventScroll: true });
  }, [idx]);

  // kiosk: every 8 s the next scene (looping) unless a touch paused it; scene 5 answers wrong by itself
  useEffect(() => {
    if (!kiosk || paused) return;
    const step = setTimeout(() => go(idx === LAST ? 0 : idx + 1, false), KIOSK_STEP_MS);
    const play = idx === 4 ? setTimeout(() => setAnswer((a) => a ?? C.s5.options[0].key), 2500) : null;
    return () => {
      clearTimeout(step);
      if (play) clearTimeout(play);
    };
  }, [kiosk, paused, idx, go]);

  const touched = useCallback(() => {
    if (!kiosk) return;
    setPaused(true);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setPaused(false), KIOSK_IDLE_MS);
  }, [kiosk]);
  useEffect(() => () => { if (idleTimer.current) clearTimeout(idleTimer.current); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else return;
      touched();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, touched]);

  const onTap = (e: React.MouseEvent<HTMLDivElement>) => {
    touched();
    if ((e.target as HTMLElement).closest(NO_TAP)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (x >= 0.7) next();
    else if (x <= 0.3) prev();
  };

  const h = (i: number) => (el: HTMLHeadingElement | null) => {
    headings.current[i] = el;
  };
  const scene = (i: number, extra = "") => ({
    hidden: idx !== i,
    "data-scene": i + 1,
    "aria-labelledby": `xp-h${i + 1}`,
    className: `xp-scene xp-scene--${i + 1}${extra ? ` ${extra}` : ""}`,
  });
  const nextBtn = (label: string, light: boolean) => (
    <div className="xp-cta">
      <button type="button" className={light ? "xp-btn xp-btn--w" : "xp-btn xp-btn--b"} onClick={next}>
        {label}
      </button>
    </div>
  );
  const run = !reduced;
  const correct = C.s5.correctKey;

  return (
    <div className="xp" lang="en" data-expo-story="" data-kiosk={kiosk ? "" : undefined}>
      <h1 className="xp-sr">{C.storyLabel}</h1>
      <p className="xp-sr" aria-live="polite" data-expo-live="">
        {C.sceneOf(idx + 1, EXPO_SCENES)}
      </p>
      <div
        className="xp-phone"
        data-tone={DARK.has(idx) ? "dark" : "light"}
        data-at={idx + 1}
        data-paused={paused ? "" : undefined}
        onClick={onTap}
        onTouchStart={(e) => {
          touched();
          const t = e.touches[0];
          touch.current = t ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchEnd={(e) => {
          const s = touch.current;
          const t = e.changedTouches[0];
          touch.current = null;
          if (!s || !t) return;
          const dx = t.clientX - s.x;
          if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(t.clientY - s.y)) return;
          if (dx < 0) next();
          else prev();
        }}
      >
        <div className="xp-chrome">
          <ol className="xp-bars" aria-hidden="true">
            {Array.from({ length: EXPO_SCENES }, (_, i) => (
              <li key={i} className={i < idx ? "is-done" : i === idx ? "is-now" : undefined}>
                <i key={`${i}-${idx}`} />
              </li>
            ))}
          </ol>
          <div className="xp-top">
            <span className="xp-brand">
              <Image src="/images/logo.png" alt="" width={22} height={22} />
              {C.brand}
            </span>
            {idx < LAST && (
              <button type="button" className="xp-skip" onClick={() => go(LAST)} data-expo-skip="">
                {C.skip}
              </button>
            )}
          </div>
        </div>

        {/* 1 HOOK */}
        <section {...scene(0)}>
          <span className="xp-eyebrow xp-rise xp-d1">{C.s1.eyebrow}</span>
          <Heading n={1} a={C.s1.h2a} b={C.s1.h2b} setRef={h(0)} />
          <div className="xp-scores xp-rise xp-d2" role="group" aria-label={C.s1.cardsLabel}>
            {C.s1.cards.map((c) => (
              <div key={c.name} className="xp-score">
                <small>{c.name}</small>
                <b>{c.score}</b>
              </div>
            ))}
          </div>
          <span className="xp-tag xp-tag--quiet xp-rise xp-d2">{C.s1.cardsLabel}</span>
          <svg className="xp-flat xp-rise xp-d3" viewBox="0 0 340 60" preserveAspectRatio="none" aria-hidden="true">
            <path pathLength={1} d="M4 34 L60 30 L120 26 L180 32 L240 28 L300 31 L336 30" />
          </svg>
          <ul className="xp-qs">
            {C.s1.questions.map((q, i) => (
              <li key={q} className={`xp-rise xp-d${4 + i}`}>
                {q}
              </li>
            ))}
          </ul>
          {nextBtn(C.s1.cta, true)}
        </section>

        {/* 2 LOOP */}
        <section {...scene(1)}>
          <span className="xp-eyebrow xp-eyebrow--blue xp-rise xp-d1">{C.s2.eyebrow}</span>
          <Heading n={2} a={C.s2.h2a} b={C.s2.h2b} setRef={h(1)} />
          <div className="xp-ring xp-rise xp-d2">
            <svg className="xp-ring__track" viewBox="0 0 290 290" aria-hidden="true">
              <circle cx="145" cy="145" r="112" />
            </svg>
            <p className="xp-ring__core">
              {C.s2.core.map((l) => (
                <span key={l}>{l}</span>
              ))}
            </p>
            <ol className="xp-ring__nodes">
              {RING.map((n, i) => (
                <li key={n.label} className="xp-node" style={{ left: n.left, top: n.top, ["--i" as string]: i }}>
                  {n.label}
                </li>
              ))}
            </ol>
          </div>
          <p className="xp-sub xp-rise xp-d3">{C.s2.sub}</p>
          {nextBtn(C.s2.cta, false)}
        </section>

        {/* 3 SHARED SYLLABUS */}
        <section {...scene(2)}>
          <span className="xp-tag xp-rise xp-d1">{C.s3.tag}</span>
          <Heading n={3} a={C.s3.h2a} b={C.s3.h2b} setRef={h(2)} />
          <div className="xp-shop xp-rise xp-d2">
            <div className="xp-topic">
              <small>{C.s3.lessonSmall}</small>
              <b>{C.s3.lessonTitle}</b>
              <span data-expo-language="">{C.s3.language(facts.hindiLive)}</span>
            </div>
            <svg className="xp-shop__lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {[10, 30, 50, 70, 90].map((x, i) => (
                <path key={x} pathLength={1} style={{ ["--i" as string]: i }} d={`M50 0 C50 55 ${x} 45 ${x} 100`} />
              ))}
            </svg>
            <ul className="xp-exams">
              {facts.exams.map((e) => (
                <li key={e.label} className={e.live ? "xp-exam is-live" : "xp-exam"} data-expo-exam={e.live ? "live" : "soon"}>
                  {e.label}
                  <i>{e.live ? C.s3.live : C.comingSoon}</i>
                </li>
              ))}
            </ul>
          </div>
          <p className="xp-sub xp-rise xp-d3">{C.s3.sub}</p>
          {nextBtn(C.s3.cta, false)}
        </section>

        {/* 4 MOCK (illustration) */}
        <section {...scene(3)}>
          <span className="xp-tag xp-rise xp-d1">{C.s4.tag}</span>
          <Heading n={4} a={C.s4.h2a} b={C.s4.h2b} setRef={h(3)} />
          <div className="xp-examui xp-rise xp-d2" aria-hidden="true">
            <div className="xp-examui__wm">{C.s4.watermark}</div>
            <div className="xp-examui__bar">
              <span>{C.s4.uiBar}</span>
              <Clock run={run && idx === 3} />
            </div>
            <div className="xp-palette">
              {Array.from({ length: 30 }, (_, i) => (
                <i key={i} className={i % 7 === 3 ? "is-m" : "is-a"} style={{ ["--i" as string]: i }} />
              ))}
            </div>
            <div className="xp-toast">{C.s4.toast}</div>
          </div>
          <ul className="xp-feats">
            {C.s4.feats.map((f, i) => (
              <li key={f} className={`xp-rise xp-d${3 + i}`}>
                {f}
              </li>
            ))}
          </ul>
          {nextBtn(C.s4.cta, true)}
        </section>

        {/* 5 MISTAKE → LESSON (interactive, client-only) */}
        <section {...scene(4)}>
          <span className="xp-tag xp-rise xp-d1">{C.s5.tag}</span>
          <Heading n={5} a={C.s5.h2a} b={C.s5.h2b} setRef={h(4)} />
          <div className="xp-q xp-rise xp-d2" data-no-tap="">
            <p id="xp-q5">{C.s5.question}</p>
            <div className="xp-answers" role="group" aria-labelledby="xp-q5">
              {C.s5.options.map((o) => {
                const state = !answer ? "" : o.key === correct ? " is-right" : o.key === answer ? " is-wrong" : "";
                return (
                  <button
                    key={o.key}
                    type="button"
                    className={`xp-ans${state}`}
                    disabled={!!answer}
                    aria-pressed={answer === o.key}
                    onClick={() => setAnswer(o.key)}
                    data-expo-option={o.key}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="xp-flow" aria-live="polite" data-expo-result={answer ? (answer === correct ? "right" : "wrong") : ""}>
            {answer && answer !== correct && (
              <div className="xp-card xp-card--vault xp-pop">
                <b>{C.s5.vaultH}</b>
                <span>{C.s5.vaultP}</span>
              </div>
            )}
            {answer === correct && (
              <div className="xp-card xp-card--right xp-pop">
                <b>{C.s5.rightH}</b>
                <span>{C.s5.explanation}</span>
              </div>
            )}
            {answer &&
              (EXPO_SUCCESSIVE_LESSON_HREF ? (
                <Link href={EXPO_SUCCESSIVE_LESSON_HREF} className="xp-card xp-card--learn xp-pop xp-pop--late">
                  <b>{C.s5.learnH}</b>
                  <span>{C.s5.learnP}</span>
                </Link>
              ) : (
                <div className="xp-card xp-card--learn xp-pop xp-pop--late" data-expo-learn="">
                  <b>{C.s5.learnH}</b>
                  <span>{C.s5.learnP}</span>
                </div>
              ))}
          </div>
          {nextBtn(C.s5.cta, false)}
        </section>

        {/* 6 Memory Lock */}
        <section {...scene(5)}>
          <span className="xp-tags xp-rise xp-d1">
            <span className="xp-tag">{C.s6.tag}</span>
            {!facts.memoryLockLive && (
              <span className="xp-tag xp-tag--soon" data-expo-ml-soon="">
                {C.comingSoon}
              </span>
            )}
          </span>
          <Heading n={6} a={C.s6.h2a} b={C.s6.h2b} setRef={h(5)} />
          <ol className="xp-days xp-rise xp-d2" aria-hidden="true">
            {C.s6.days.map((d, i) => (
              <li key={d} style={{ ["--i" as string]: i }}>
                <span className="xp-days__card">Q</span>
                <span className="xp-days__label">{d}</span>
              </li>
            ))}
          </ol>
          <div className="xp-recall xp-rise xp-d3" aria-hidden="true">
            <span>{C.s6.recall}</span>
            <span className="xp-meter">
              <i />
            </span>
          </div>
          <p className="xp-sub xp-rise xp-d4">{C.s6.sub}</p>
          {nextBtn(C.s6.cta, false)}
        </section>

        {/* 7 COINS (dark + gold) */}
        <section {...scene(6, "xp-scene--coins")}>
          <span className="xp-tag xp-rise xp-d1" data-expo-coins-tag="">
            {C.s7.tag}
          </span>
          <Heading n={7} a={C.s7.h2a} b={C.s7.h2b} setRef={h(6)} />
          <div className="xp-coinrow xp-rise xp-d2">
            <span className="xp-coin" aria-hidden="true">
              <CoinIconLarge size={74} />
            </span>
            <span>
              <span className="xp-bal">
                <CountUp value={C.s7.balance} run={run && idx === 6} />
              </span>
              <small className="xp-muted">{C.s7.balanceLabel}</small>
            </span>
          </div>
          <ul className="xp-earn xp-rise xp-d3">
            {C.s7.earn.map((r) => (
              <li key={r.label}>
                <span>
                  {r.label}
                  {r.example && <span className="xp-tag xp-tag--mini">{C.example}</span>}
                </span>
                <b>{r.value}</b>
              </li>
            ))}
          </ul>
          <div className="xp-store xp-rise xp-d4">
            <p className="xp-store__h">
              <b>{C.s7.storeH}</b>
              <span className="xp-tag xp-tag--mini">{C.s7.priceNote}</span>
            </p>
            <ul>
              {C.s7.store.map((it) => (
                <li key={it.key}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {STORE_ICON[it.key]}
                  </svg>
                  {it.label}
                  <b>{it.price}</b>
                </li>
              ))}
            </ul>
          </div>
          <p className="xp-note xp-rise xp-d5">
            {C.s7.cohortLine} {C.s7.noCash}
          </p>
          {nextBtn(C.s7.cta, true)}
        </section>

        {/* 8 TRUST */}
        <section {...scene(7)}>
          <span className="xp-tag xp-rise xp-d1">{C.s8.tag}</span>
          <Heading n={8} a={C.s8.h2a} b={C.s8.h2b} setRef={h(7)} />
          <div className="xp-tiles">
            <div className="xp-tile xp-rise xp-d2">
              <h3>{C.s8.aiH}</h3>
              <p>{C.s8.aiP}</p>
              <ol className="xp-pipe">
                {C.s8.pipe.map((p, i) => (
                  <li key={p} style={{ ["--i" as string]: i }}>
                    {p}
                  </li>
                ))}
              </ol>
            </div>
            <div className="xp-tile xp-rise xp-d3">
              <h3>{C.s8.bharatH}</h3>
              <p data-expo-bharat="">
                {C.s8.bharatLang(facts.hindiLive)} {C.s8.bharatStory}
              </p>
            </div>
            {facts.featured.length > 0 && (
              <div className="xp-tile xp-rise xp-d4">
                <h3>{C.s8.featuredH}</h3>
                <ul className="xp-featured">
                  {facts.featured.map((f) => (
                    <li key={f.outlet}>{f.date ? `${f.outlet} · ${f.date}` : f.outlet}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {nextBtn(C.s8.cta, false)}
        </section>

        {/* 9 ASPIRATION */}
        <section {...scene(8)}>
          <span className="xp-tag xp-rise xp-d1">{C.s9.tag}</span>
          <Heading n={9} a={C.s9.h2a} b={C.s9.h2b} setRef={h(8)} />
          <ul className="xp-roles">
            {EXPO_ROLES.map((r, i) => (
              <li key={r.key} className={`xp-role xp-rise xp-d${2 + i}`}>
                {r.image ? <Image className="xp-role__img" src={r.image.src} alt={r.image.alt} fill sizes="180px" /> : <RoleIcon icon={r.icon} />}
                <span>{r.label}</span>
              </li>
            ))}
          </ul>
          <p className="xp-big xp-rise xp-d6">
            <b>{C.s9.big}</b>
            <span>
              {C.s9.goal} {C.s9.cglLive(facts.cglLive)}
            </span>
          </p>
          <p className="xp-next xp-rise xp-d7" data-expo-next="">
            <span className="xp-tag xp-tag--soon">{C.s9.nextTag}</span>
            <span>{C.s9.next}</span>
          </p>
          {nextBtn(C.s9.cta, true)}
        </section>

        {/* 10 YOUR TURN */}
        <section {...scene(9)}>
          <span className="xp-tag xp-rise xp-d1">{C.s10.tag}</span>
          {/* the challenge shows only with a mock (EXPO_CHALLENGE_MOCK_ID); without one, no challenge text at all */}
          <Heading
            n={10}
            a={challengeHref ? C.s10.h2a : C.s10.h2aOpen}
            b={challengeHref ? C.s10.h2b : C.s10.h2bOpen}
            setRef={h(9)}
          />
          <div className="xp-turn xp-rise xp-d2">
            {kiosk && (
              <Image className="xp-qr" src={EXPO_QR_SRC} alt={C.s10.qrAlt} width={132} height={132} data-expo-qr="" />
            )}
            {challengeHref ? (
              <p data-expo-length="">{C.s10.length(facts.challenge)}</p>
            ) : (
              <p data-expo-open="">{C.s10.open}</p>
            )}
          </div>
          {challengeHref && (
            <Link href={challengeHref} className="xp-btn xp-btn--b xp-rise xp-d2" data-expo-challenge="">
              {C.s10.start}
            </Link>
          )}
          <div className="xp-fb xp-rise xp-d3" data-no-tap="" data-expo-feedback={feedback.kind}>
            <h3>{C.s10.feedbackH}</h3>
            {feedback.kind === "form" ? (
              <FeedbackForm active={idx === LAST} refCode={refCode} />
            ) : feedback.kind === "fallback" ? (
              <a className="xp-btn xp-btn--g" href={feedback.url} target="_blank" rel="noopener noreferrer" data-expo-fallback="">
                {C.s10.fallbackLink}
              </a>
            ) : (
              <p className="xp-sub">{C.s10.presenters}</p>
            )}
          </div>
          <div className="xp-cta xp-cta--end">
            <a className="xp-btn xp-btn--g" href={shareHref} target="_blank" rel="noopener noreferrer" data-expo-share="">
              {C.s10.share}
            </a>
            <button type="button" className="xp-btn xp-btn--g" onClick={() => go(0)} data-expo-again="">
              {C.s10.again}
            </button>
          </div>
        </section>
      </div>

      {kiosk && (
        <aside className="xp-kiosk-qr" aria-label={C.s10.qrText}>
          <Image src={EXPO_QR_SRC} alt={C.s10.qrAlt} width={200} height={200} />
          <b>{C.s10.qrText}</b>
          <span>{C.s10.qrUrl}</span>
        </aside>
      )}
    </div>
  );
}
