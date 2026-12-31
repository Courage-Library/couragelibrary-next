import s from "./student-ui.module.css";

/**
 * UI-0 FOUNDATION — the signature 5-step topic rail: learned → practiced → mocked → revised → mastered.
 * Honest by construction: a step is drawn only when its state is KNOWN (true = done, false = not yet); an unknown step
 * (null / missing) is not drawn at all, and a rail with no known step renders nothing. Today only "learned" has data
 * (user_lesson_progress), so steps 2–5 stay undrawn until their data exists (owner, 31 Dec 2026).
 */
export const RAIL_STEPS = ["learned", "practiced", "mocked", "revised", "mastered"] as const;
export type RailStep = (typeof RAIL_STEPS)[number];
export type RailState = Partial<Record<RailStep, boolean | null>>;

const LABEL: Record<RailStep, string> = { learned: "Learned", practiced: "Practiced", mocked: "Mocked", revised: "Revised", mastered: "Mastered" };

export function TopicRail({ steps, topic }: { steps: RailState | null | undefined; topic?: string }) {
  if (!steps) return null;
  const known = RAIL_STEPS.filter((k) => typeof steps[k] === "boolean");
  if (!known.length) return null;
  const said = known.map((k) => `${LABEL[k]}: ${steps[k] ? "done" : "not yet"}`).join(", ");
  return (
    <span className={s.rail} data-topic-rail="" data-known={known.join(",")}>
      {known.map((k) => (
        <span key={k} className={steps[k] ? `${s.seg} ${s.segOn}` : s.seg} data-step={k} data-done={steps[k] ? "" : undefined} aria-hidden="true" />
      ))}
      <span className={s.srOnly}>{topic ? `${topic}. ${said}` : said}</span>
    </span>
  );
}
