"use client";

import { useEffect, useState, type FocusEvent, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { Icon } from "@/components/icons/icon";

/**
 * SIGNIN-REDESIGN-1 Part 1 (owner-approved reference: signin-design-v3.html) — THE rotating brand panel of the auth
 * pages. Look only: no auth logic lives here.
 *   4 cards: 1 the promise (passed in by AuthShell — the AUTH-UX-1 tagline, sentence, three true features and the
 *   early-access note), 2 a wrong answer becomes a lesson (Example), 3 where marks were lost (Example), 4 the learning
 *   loop as a ring (6 numbered steps clockwise, a travelling dot, centre "Repeat / weak topics first").
 *   Motion: one card every 6 s; pauses while the pointer is over the panel or focus is inside it; a Pause / Play
 *   button stops it (and the travelling dot); NO auto-rotation and no dot for prefers-reduced-motion. Until the client
 *   has read the media query nothing moves (the server render is the still state).
 *   Screen readers: a carousel region; one card exposed at a time (the others aria-hidden + inert); announcements only
 *   while it is not rotating (aria-live off, else polite).
 *   Desktop (≥ 1024 px): the full cards. Phone: a compact strip (title + one line) with the same dots.
 * Colours: white text on the band and on darker (blue-deep) insets only — SIGNIN-REDESIGN-1 S-6 checks AA contrast.
 */
export const AUTH_ROTATE_MS = 6000;
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
export const AUTH_CARD_KEYS = ["promise", "mistake", "marks", "loop"] as const;

/** the compact phone strip: one title and one line per card (same order as the cards) */
export const AUTH_STRIP: ReadonlyArray<readonly [string, string]> = [
  ["Learn smarter. Prepare independently.", "Mocks, topic practice and a Mistake Vault."],
  ["A wrong answer becomes a lesson.", "Every mistake links to the right topic."],
  ["See where marks were lost.", "Your result shows what to fix next."],
  ["One loop until every topic is strong.", "Learn, practice, test, fix, and go round again."],
];

/** the one rule for automatic rotation (pure, so the gate can check every case) */
export function shouldAutoRotate(s: { reduced: boolean; paused: boolean; hovered: boolean; focused: boolean }): boolean {
  return !s.reduced && !s.paused && !s.hovered && !s.focused;
}

/* ------------------------------------------------------------------ card 4: the ring */
export const LOOP_STEPS = ["Learn", "Practice", "Mock", "Weak topics", "Fix", "Improve"] as const;
const W = 400;
const H = 330;
const CX = 200;
const CY = 165;
const R = 105;
const f1 = (n: number) => n.toFixed(1);
/** station i sits at -90° + i·60° (12 o'clock first, then clockwise in screen coordinates) */
export const LOOP_NODES = LOOP_STEPS.map((name, i) => {
  const a = ((-90 + i * 60) * Math.PI) / 180;
  const m = ((-60 + i * 60) * Math.PI) / 180;
  const lr = R + 34;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const anchor: "start" | "end" | "middle" = c > 0.3 ? "start" : c < -0.3 ? "end" : "middle";
  const lx = CX + lr * c;
  return {
    n: i + 1,
    name,
    x: CX + R * c,
    y: CY + R * s,
    // the arrow head halfway to the next station, pointing along the clockwise tangent
    ax: CX + R * Math.cos(m),
    ay: CY + R * Math.sin(m),
    rot: -60 + i * 60 + 90,
    lx: anchor === "start" ? lx - 6 : anchor === "end" ? lx + 6 : lx,
    ly: CY + lr * s + (s < -0.9 ? -2 : s > 0.9 ? 12 : 5),
    anchor,
  };
});
const RING_PATH = `M${CX},${CY - R} a${R},${R} 0 1,1 -0.01,0`;
export const LOOP_LABEL = `Learning loop: ${LOOP_STEPS.map((s, i) => `${i + 1} ${s}`).join(", ")}, then back to ${LOOP_STEPS[0]}`;

/** `moving` false → no travelling dot at all (reduced motion, paused, or before the client knows) */
export function LoopRing({ moving }: { moving: boolean }) {
  return (
    <svg className="cl-ring" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={LOOP_LABEL} data-loop-ring="">
      <circle className="cl-ring__track" cx={CX} cy={CY} r={R} fill="none" strokeWidth={2} strokeDasharray="2 7" strokeLinecap="round" />
      {LOOP_NODES.map((p) => (
        <path key={`a${p.n}`} className="cl-ring__arrow" d="M-5,-5 L2,0 L-5,5" transform={`translate(${f1(p.ax)},${f1(p.ay)}) rotate(${p.rot})`} fill="none" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {moving && (
        <circle className="cl-ring__dot" r={6} data-loop-dot="">
          <animateMotion dur="12s" repeatCount="indefinite" path={RING_PATH} />
        </circle>
      )}
      {LOOP_NODES.map((p) => (
        <g key={`n${p.n}`} className={p.n === LOOP_STEPS.length ? "cl-ring__node cl-ring__node--last" : "cl-ring__node"} data-loop-step={p.n}>
          <circle cx={f1(p.x)} cy={f1(p.y)} r={20} strokeWidth={2} />
          <text x={f1(p.x)} y={f1(p.y + 5)} textAnchor="middle" className="cl-ring__num">
            {p.n}
          </text>
        </g>
      ))}
      {LOOP_NODES.map((p) => (
        <text key={`l${p.n}`} className="cl-ring__label" x={f1(p.lx)} y={f1(p.ly)} textAnchor={p.anchor}>
          {p.name}
        </text>
      ))}
      <text className="cl-ring__centre" x={CX} y={CY - 4} textAnchor="middle">
        Repeat
      </text>
      <text className="cl-ring__sub" x={CX} y={CY + 18} textAnchor="middle">
        weak topics first
      </text>
    </svg>
  );
}

/* ------------------------------------------------------------------ cards 2–4 */
function ExampleTag() {
  return <span className="cl-car__tag">Example</span>;
}

function MistakeCard() {
  return (
    <>
      <p className="cl-auth__tag font-heading">A wrong answer becomes a lesson.</p>
      <p className="cl-auth__sentence">Every mistake is saved, with a link straight to the topic you need.</p>
      <div className="cl-car__mini">
        <ExampleTag />
        <p className="cl-car__q">A price rises 20%, then falls 20%. Net change?</p>
        <ul className="cl-car__opts">
          <li className="cl-car__opt cl-car__opt--wrong">
            <span>No change</span>
            <Icon icon={X} size={16} />
            <span className="sr-only">(your answer, wrong)</span>
          </li>
          <li className="cl-car__opt">
            <span>4% loss</span>
            <Icon icon={Check} size={16} />
            <span className="sr-only">(correct answer)</span>
          </li>
        </ul>
        <p className="cl-car__saved">
          Saved to your Mistake Vault <span className="cl-car__chip">Learn: Successive %</span>
        </p>
      </div>
    </>
  );
}

const MARKS: ReadonlyArray<readonly [string, number, boolean]> = [
  ["Reasoning", 78, false],
  ["Quant", 41, true],
  ["English", 66, false],
  ["GK", 59, false],
];
function MarksCard() {
  return (
    <>
      <p className="cl-auth__tag font-heading">See exactly where marks were lost.</p>
      <p className="cl-auth__sentence">After every mock, your result shows the weak sections and topics to fix next.</p>
      <div className="cl-car__mini">
        <ExampleTag />
        <ul className="cl-car__bars">
          {MARKS.map(([name, pct, low]) => (
            <li key={name} className="cl-car__bar">
              <span>{name}</span>
              <span className="cl-car__track" aria-hidden="true">
                <i className={low ? "cl-car__fill cl-car__fill--low" : "cl-car__fill"} style={{ width: `${pct}%` }} />
              </span>
              <span>{pct}%</span>
            </li>
          ))}
        </ul>
        <p className="cl-car__saved">
          Fix next: <span className="cl-car__chip">Quant · Percentage</span>
        </p>
      </div>
    </>
  );
}

function LoopCard({ moving }: { moving: boolean }) {
  return (
    <>
      <p className="cl-auth__tag font-heading">One loop until every topic is strong.</p>
      <p className="cl-auth__sentence">Learn, practice, test, find weak spots, fix them, and go round again.</p>
      <LoopRing moving={moving} />
    </>
  );
}

/* ------------------------------------------------------------------ the carousel */
export function AuthCarousel({ first }: { first: ReactNode }) {
  const [cur, setCur] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // still until the client has read the media query: the server render never moves
  const [reduced, setReduced] = useState(true);

  useEffect(() => {
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const rotating = shouldAutoRotate({ reduced, paused, hovered, focused });
  useEffect(() => {
    if (!rotating) return;
    const t = setInterval(() => setCur((c) => (c + 1) % AUTH_CARD_KEYS.length), AUTH_ROTATE_MS);
    return () => clearInterval(t);
  }, [rotating]);

  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
  };
  const n = AUTH_CARD_KEYS.length;
  const cards: ReactNode[] = [first, <MistakeCard key="m" />, <MarksCard key="k" />, <LoopCard key="l" moving={!reduced && !paused} />];

  return (
    <section
      className="cl-car"
      aria-roledescription="carousel"
      aria-label="What you get"
      data-auth-carousel=""
      data-rotating={rotating ? "on" : "off"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
    >
      <div className="cl-car__slides" aria-live={rotating ? "off" : "polite"}>
        {cards.map((c, i) => (
          <div
            key={AUTH_CARD_KEYS[i]}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${n}`}
            aria-hidden={i !== cur || undefined}
            inert={i !== cur || undefined}
            className={i === cur ? "cl-car__slide is-on" : "cl-car__slide"}
            data-auth-card={AUTH_CARD_KEYS[i]}
          >
            {c}
          </div>
        ))}
      </div>
      <div className="cl-car__strip" aria-live={rotating ? "off" : "polite"}>
        {AUTH_STRIP.map(([title, line], i) => (
          <div
            key={AUTH_CARD_KEYS[i]}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${n}`}
            aria-hidden={i !== cur || undefined}
            className={i === cur ? "cl-car__line is-on" : "cl-car__line"}
            data-auth-strip={AUTH_CARD_KEYS[i]}
          >
            <p className="cl-car__lt font-heading">{title}</p>
            <p className="cl-car__ll">{line}</p>
          </div>
        ))}
      </div>
      <div className="cl-car__controls">
        <div role="group" aria-label="Choose a card" className="cl-car__dots">
          {AUTH_CARD_KEYS.map((k, i) => (
            <button key={k} type="button" className="cl-car__dot" aria-label={`Show card ${i + 1} of ${n}`} aria-current={i === cur ? "true" : undefined} onClick={() => setCur(i)} data-auth-dot={i + 1}>
              <span aria-hidden="true" />
            </button>
          ))}
        </div>
        {!reduced && (
          <button type="button" className="cl-car__pause" onClick={() => setPaused((p) => !p)} data-auth-pause={paused ? "play" : "pause"}>
            {paused ? "Play" : "Pause"}
          </button>
        )}
      </div>
    </section>
  );
}
