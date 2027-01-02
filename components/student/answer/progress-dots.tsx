import a from "./player.module.css";

/**
 * UI-3 — the progress strip of a set: one dot per question, right (green) / wrong (red) / skipped (mist) so far and the
 * current one in ink. Decorative for sighted readers; a screen reader hears one sentence ("So far: 2 right, 1 wrong,
 * 0 skipped"; the question number is said once, by the caller). No hooks.
 */
export type DotState = "right" | "wrong" | "skipped" | "open";

const CLS: Record<DotState, string> = { right: a.dotRight, wrong: a.dotWrong, skipped: a.dotSkipped, open: "" };

export function ProgressDots({ states, current }: { states: DotState[]; current: number }) {
  if (!states.length) return null;
  const n = (k: DotState) => states.filter((x) => x === k).length;
  return (
    <div data-progress-dots="">
      <ol className={a.dots} aria-hidden="true">
        {states.map((st, i) => (
          <li key={i} className={`${a.dot} ${i === current && st === "open" ? a.dotNow : CLS[st]}`} data-dot={i === current && st === "open" ? "now" : st} />
        ))}
      </ol>
      <p className={a.srOnly}>{`So far: ${n("right")} right, ${n("wrong")} wrong, ${n("skipped")} skipped.`}</p>
    </div>
  );
}
