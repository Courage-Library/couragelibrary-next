/**
 * RESIL-MOCK R7 (owner D3, 31 Dec 2026) — the server is authoritative: an answer the server did not receive before the
 * deadline (+ the 30 s grace for answers in flight) is NOT counted. The student is told exactly which answers, by
 * comparing what this device still holds with what the server stored. A device copy the server already has (only the
 * reply was lost) is not reported. The device clock is never used.
 * Pure (unit-tested offline: scripts/test_resil_mock.cjs).
 */
export type LocalAnswer = { mockQuestionId: string; selectedOption: string | null };
export type ServerAnswer = { selectedOption: string | null; isMarkedForReview: boolean };

/**
 * The question numbers (sorted) whose answer on this device differs from the server's stored answer. Only questions of
 * this attempt (`orders`) count; a "marked for review" flag alone is not an answer.
 */
export function answersNotReceived(local: LocalAnswer[], server: Record<string, ServerAnswer | undefined>, orders: Record<string, number>): number[] {
  const out = new Set<number>();
  for (const l of local) {
    const n = orders[l.mockQuestionId];
    if (!Number.isInteger(n)) continue;
    const mine = l.selectedOption ?? null;
    const theirs = server[l.mockQuestionId]?.selectedOption ?? null;
    if (mine !== theirs) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * R1: before a submit, the answers on this device that the server holds differently (an answer or a review mark) are
 * sent again — a late, older copy can never decide the score.
 */
export function answersToResend(device: Record<string, ServerAnswer | undefined>, server: Record<string, ServerAnswer | undefined>): string[] {
  const out: string[] = [];
  for (const [id, mine] of Object.entries(device)) {
    if (!mine) continue;
    const theirs = server[id];
    if ((mine.selectedOption ?? null) !== (theirs?.selectedOption ?? null) || Boolean(mine.isMarkedForReview) !== Boolean(theirs?.isMarkedForReview)) out.push(id);
  }
  return out.sort();
}

/** "Question 3" · "Questions 3 and 7" · "Questions 3, 7 and 9" */
export function formatQuestionList(numbers: number[]): string {
  const n = [...numbers].sort((a, b) => a - b);
  if (n.length === 0) return "";
  if (n.length === 1) return `Question ${n[0]}`;
  return `Questions ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/** the notice text (one place, so the player fixture, the result page and the gate say the same thing) */
export function notReceivedMessage(numbers: number[]): string {
  if (numbers.length === 0) return "";
  const count = numbers.length === 1 ? "1 answer was" : `${numbers.length} answers were`;
  return `${count} not received by the server before the time limit, so ${numbers.length === 1 ? "it was" : "they were"} not counted: ${formatQuestionList(numbers)}.`;
}
