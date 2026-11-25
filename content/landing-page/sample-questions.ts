/**
 * LANDING-2 §2.4 "Try a question" (owner decision D3, 2026-11-25): the OWNER-CURATED published question ids shown on
 * "/" and "/hi" without sign-up. Every id is re-checked at read time by lib/landing/public-stats.server.ts (published,
 * current published version, not PRO-reserved, valid answer key, explanation present, topic with a lesson, never used
 * in a live / upcoming / scheduled mock); an id that fails any check is skipped, and with none left the section is
 * hidden. Empty until the owner approves the list (LANDING-2 report: today only 1 SSC CGL question passes every rule).
 */
export const LANDING_SAMPLE_QUESTION_IDS: readonly string[] = [];
