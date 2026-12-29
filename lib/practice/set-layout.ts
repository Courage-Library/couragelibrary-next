import type { CSSProperties } from "react";

/**
 * PASSAGE-GROUPS P2b: a practice page holding a reading / cloze set is 48rem wide (max-w-3xl) below 1280 px and 72rem
 * (max-w-6xl) from 1280 px, for the passage column. Inline, not an xl max-width class: the root stylesheet is at its cap
 * (ROUTE-JS-BUDGET, owner 29 Dec 2026) and no page on main ships that class. The switch is at the same viewport width as
 * the xl breakpoint (80rem = 1280 px; 100vw includes the scrollbar, as the media query does).
 */
export const PRACTICE_SET_CONTAINER_STYLE: CSSProperties = { maxWidth: "max(48rem, min(72rem, calc((100vw - 1279.98px) * 100000)))" };
