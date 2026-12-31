import type { ReactNode } from "react";
import { PrimaryButton, SecondaryButton } from "./buttons";
import s from "./student-ui.module.css";

/**
 * UI-0 FOUNDATION — the finish screen pattern (practice summary, mock result, Daily 10Q, Memory Lock done, lesson end):
 * one meta line → ONE big light number → an optional delta (coral only when it is a real improvement) → an optional
 * RewardRow → a list (e.g. "Your mistakes") → one primary action (+ one quiet secondary, e.g. "Done").
 * No number = nothing rendered (a finish screen never invents a score). Server component.
 */
export interface FinishScreenProps {
  meta?: string | null;
  /** the one big number, e.g. "7 of 10" — required: null / empty renders nothing */
  value: string | number | null | undefined;
  valueLabel?: string;
  /** e.g. "+2 vs your last attempt"; improved = a real improvement (coral), otherwise quiet text */
  delta?: { text: string; improved: boolean } | null;
  /** a <RewardRow> or nothing — rewards are shown only when earned, with their reason */
  reward?: ReactNode;
  list?: ReactNode;
  primary: { href: string; label: string };
  secondary?: { href: string; label: string } | null;
  headingLevel?: 1 | 2;
}

export function FinishScreen({ meta, value, valueLabel, delta, reward, list, primary, secondary, headingLevel = 1 }: FinishScreenProps) {
  if (value === null || value === undefined || value === "") return null;
  const H = headingLevel === 1 ? "h1" : "h2";
  return (
    <section className={s.finish} data-finish-screen="">
      {meta ? <p className={s.finishMeta}>{meta}</p> : null}
      <H className={s.big} data-big-number="">
        {value}
        {valueLabel ? <span className={s.bigLabel}>{valueLabel}</span> : null}
      </H>
      {delta?.text ? (
        <p className={delta.improved ? `${s.delta} ${s.deltaUp}` : s.delta} data-delta={delta.improved ? "up" : "flat"}>
          {delta.text}
        </p>
      ) : null}
      {reward || null}
      {list ? <div className={s.finishList}>{list}</div> : null}
      <div className={s.actions}>
        {secondary ? <SecondaryButton href={secondary.href}>{secondary.label}</SecondaryButton> : null}
        <PrimaryButton href={primary.href}>{primary.label}</PrimaryButton>
      </div>
    </section>
  );
}

/**
 * The reward line of a finish screen: what was earned and WHY. Both parts are required — a reward without its reason
 * renders nothing. UI-0 ships it unused: coins, badges and Veer wait for their own lanes (owner, 31 Dec 2026).
 */
export function RewardRow({ title, reason }: { title: string | null | undefined; reason: string | null | undefined }) {
  if (!title || !reason) return null;
  return (
    <p className={s.reward} data-reward-row="">
      <span className={s.rewardTitle}>{title}</span>
      <span className={s.rewardReason}>{reason}</span>
    </p>
  );
}
