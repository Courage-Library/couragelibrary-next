/**
 * PASSAGE-GROUPS P2b: the practice set texts (mockup "P2b · Practice"). Their own module, not content/practice.ts: the
 * report-question button (on the mock result and drill pages) imports PRACTICE_COPY whole, and these are for the practice
 * runner only (ROUTE-JS-BUDGET, owner 29 Dec 2026).
 */
export const PRACTICE_SET_COPY = {
  setPill: (position: number, count: number) => `Set · Q${position} of ${count}`,
  setStrip: "Questions in this set",
  setCurrent: "current question",
} as const;
