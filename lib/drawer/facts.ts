/**
 * UI-1 avatar drawer (owner, mockup "Avatar drawer · before / after", 1 Jan 2027) — the drawer's honest facts, as the
 * words the drawer shows. Pure (the route builds them, gate UI1-TODAY checks them): a fact is a string only when it is
 * REAL — a failed read, a feature that is off or a zero gives null, and the drawer keeps that spot hidden.
 *   exam      the main exam's name, before the @Courage ID
 *   streak    "6-day streak" — a live streak of 1+ (last qualifying day today or yesterday, India time); on = today counts
 *   locked    "12 locked" — Memory Lock items locked (Memory Lock on and allowed for this student)
 *   due       "6 due" — Memory Lock items due today (the Memory Lock page's own rule), on the Mistake Vault row
 *   caToday   "Today" — a story is published for today's India date, on the Current Affairs row
 *   plan      "Free during early access" — only while the paywall switch is KNOWN to be off (unknown → hidden)
 */
export type DrawerFacts = {
  exam: string | null;
  streak: { text: string; on: boolean } | null;
  locked: string | null;
  due: string | null;
  caToday: string | null;
  plan: string | null;
};

export const NO_FACTS: DrawerFacts = { exam: null, streak: null, locked: null, due: null, caToday: null, plan: null };
export const DRAWER_FACTS_PATH = "/api/student/drawer-facts";
export const EARLY_ACCESS_LINE = "Free during early access";

export interface DrawerFactsInput {
  examTitle: string | null;
  /** null = the read failed */
  streak: { days: number; doneToday: boolean } | null;
  /** null = Memory Lock off, not allowed, or the read failed */
  memoryLock: { due: number; locked: number } | null;
  /** null = the read failed */
  caPublishedToday: boolean | null;
  paywall: "on" | "off" | "unknown";
}

const positive = (n: number | null | undefined): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;

export function drawerFactsView(i: DrawerFactsInput): DrawerFacts {
  const exam = typeof i.examTitle === "string" && i.examTitle.trim() ? i.examTitle.trim() : null;
  return {
    exam,
    streak: i.streak && positive(i.streak.days) ? { text: `${i.streak.days}-day streak`, on: i.streak.doneToday === true } : null,
    locked: i.memoryLock && positive(i.memoryLock.locked) ? `${i.memoryLock.locked} locked` : null,
    due: i.memoryLock && positive(i.memoryLock.due) ? `${i.memoryLock.due} due` : null,
    caToday: i.caPublishedToday === true ? "Today" : null,
    plan: i.paywall === "off" ? EARLY_ACCESS_LINE : null,
  };
}
