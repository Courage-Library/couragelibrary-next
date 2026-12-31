import s from "./student-ui.module.css";

/**
 * UI-0 FOUNDATION — THE status vocabulary (decision 112): Not started · Not enough data · Weak · Improving · Strong · Mastered.
 * Owner 31 Dec 2026: Mastered = solid green + tick, Strong = light green. Improving uses the blue tint (the amber of the
 * mockup is fenced to the exam timer, BRAND-1 B-08). No status = nothing rendered: the caller passes a status only when
 * its data says so (Weak / Improving / Strong need per-topic results, which do not exist yet).
 */
export const STATUSES = ["not-started", "not-enough-data", "weak", "improving", "strong", "mastered"] as const;
export type TopicStatus = (typeof STATUSES)[number];

const TEXT: Record<TopicStatus, string> = {
  "not-started": "Not started",
  "not-enough-data": "Not enough data",
  weak: "Weak",
  improving: "Improving",
  strong: "Strong",
  mastered: "Mastered",
};
const TONE: Record<TopicStatus, string> = {
  "not-started": s.chipNeutral,
  "not-enough-data": s.chipNeutral,
  weak: s.chipWeak,
  improving: s.chipImproving,
  strong: s.chipStrong,
  mastered: s.chipMastered,
};

export function StatusChip({ status }: { status: TopicStatus | null | undefined }) {
  if (!status || !(status in TEXT)) return null;
  return (
    <span className={`${s.chip} ${TONE[status]}`} data-status={status}>
      {status === "mastered" && (
        <svg className={s.tick} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <path d="M2.5 6.2 5 8.5l4.5-5" />
        </svg>
      )}
      {TEXT[status]}
    </span>
  );
}
