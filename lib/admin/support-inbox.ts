/**
 * ADMIN-UX-13 (item 150): Reports & support — ONE inbox for Tickets · Question reports · Community flags. Pure (no clients,
 * no env; the offline gate ADMIN-UX-13 loads it): the status → chip mapping of each kind, "waiting", the dismiss-reason
 * rule and the search. Display mapping ONLY — the stored statuses and the actions are unchanged (owner decisions 3–4).
 */
export type InboxKind = "tickets" | "reports" | "flags";

export interface InboxChip {
  key: string;
  label: string;
  /** stored statuses shown under this chip */
  statuses: readonly string[];
}

/** Tickets: Open (OPEN + IN_PROGRESS) · Answered (RESOLVED) · Closed (CLOSED) — owner decision 3 */
export const TICKET_CHIPS: readonly InboxChip[] = [
  { key: "open", label: "Open", statuses: ["OPEN", "IN_PROGRESS"] },
  { key: "answered", label: "Answered", statuses: ["RESOLVED"] },
  { key: "closed", label: "Closed", statuses: ["CLOSED"] },
];

/** Question reports: the stored state machine, REJECTED shown as "Dismissed" */
export const REPORT_CHIPS: readonly InboxChip[] = [
  { key: "open", label: "Open", statuses: ["OPEN"] },
  { key: "review", label: "Under review", statuses: ["UNDER_REVIEW"] },
  { key: "verified", label: "Verified", statuses: ["VERIFIED"] },
  { key: "resolved", label: "Resolved", statuses: ["RESOLVED"] },
  { key: "dismissed", label: "Dismissed", statuses: ["REJECTED"] },
];

/** Community flags: Waiting (PENDING) · Kept (RESOLVED_DISMISSED) · Hidden (RESOLVED_REMOVED) */
export const FLAG_CHIPS: readonly InboxChip[] = [
  { key: "waiting", label: "Waiting", statuses: ["PENDING"] },
  { key: "kept", label: "Kept", statuses: ["RESOLVED_DISMISSED"] },
  { key: "hidden", label: "Hidden", statuses: ["RESOLVED_REMOVED"] },
];

export const CHIPS: Record<InboxKind, readonly InboxChip[]> = { tickets: TICKET_CHIPS, reports: REPORT_CHIPS, flags: FLAG_CHIPS };

/** what "waiting" means for each kind (the counts on the inbox) */
export const WAITING_STATUSES: Record<InboxKind, readonly string[]> = {
  tickets: ["OPEN", "IN_PROGRESS"],
  reports: ["OPEN", "UNDER_REVIEW"],
  flags: ["PENDING"],
};

export function chipOf(kind: InboxKind, status: string | null | undefined): InboxChip | null {
  return CHIPS[kind].find((c) => c.statuses.includes(String(status))) ?? null;
}

export function chipCounts(kind: InboxKind, statuses: ReadonlyArray<string | null | undefined>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of CHIPS[kind]) out[c.key] = statuses.filter((s) => c.statuses.includes(String(s))).length;
  return out;
}

export const isWaiting = (kind: InboxKind, status: string | null | undefined) => WAITING_STATUSES[kind].includes(String(status));

/** Dismiss (REJECTED) needs a reason of at least this many characters — in the page AND the API route (owner decision 4) */
export const DISMISS_REASON_MIN = 5;
export function validDismissReason(reason: unknown): boolean {
  return typeof reason === "string" && reason.trim().length >= DISMISS_REASON_MIN;
}

/** case-insensitive "contains" over the given texts */
export function matchesText(q: string, ...texts: Array<string | null | undefined>): boolean {
  const s = q.trim().toLowerCase();
  return !s || texts.some((t) => typeof t === "string" && t.toLowerCase().includes(s));
}

/** the ticket status choices after sending a reply (stored values unchanged) */
export const TICKET_SEND_STATUSES = [
  { value: "RESOLVED", label: "Answered" },
  { value: "IN_PROGRESS", label: "Still open" },
  { value: "CLOSED", label: "Closed" },
] as const;

export const FLAG_REASONS: Record<string, string> = {
  SPAM: "Spam",
  TOXICITY: "Rude or hurtful",
  INAPPROPRIATE: "Inappropriate",
  MISINFORMATION: "Wrong information",
  DUPLICATE: "Duplicate",
  OTHER: "Something else",
};

export const REPORT_ISSUES: Record<string, string> = {
  WRONG_ANSWER_KEY: "Wrong answer key",
  TYPO_OR_UNCLEAR: "Typo or unclear wording",
  TRANSLATION_ERROR: "Translation problem",
  INCORRECT_ANSWER: "Wrong answer key",
  QUESTION_TEXT_ERROR: "Mistake in the question",
  TYPO: "Typo",
  AMBIGUOUS: "Unclear wording",
  OUTDATED_INFORMATION: "Out of date",
  DUPLICATE: "Duplicate",
  INCORRECT_EXPLANATION: "Wrong explanation",
  OTHER: "Something else",
};
export const issueLabel = (t: string | null | undefined) => (t ? (REPORT_ISSUES[t] ?? t.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())) : "Report");

export interface WaitingCounts {
  tickets: number | null;
  /** null for staff (question reports are admin-only) or when the count could not be read */
  reports: number | null;
  flags: number | null;
}

/** one community flag with its post in context (built by loadFlagInbox, lib/admin/support-inbox.server.ts) */
export interface FlagInboxItem {
  id: string;
  status: string;
  reason: string;
  details: string | null;
  createdAt: string;
  targetType: "THREAD" | "MESSAGE";
  targetId: string;
  /** flags on the same post (any status) */
  flagCount: number;
  threadId: string | null;
  threadTitle: string;
  threadLocked: boolean;
  /** the flagged post (a message, or the thread's first message) */
  post: { text: string; author: string; createdAt: string | null; removed: boolean } | null;
  /** the message it replied to, when there is one */
  before: { text: string; author: string } | null;
}
