/**
 * EXAM-INTAKE-1 E2: what the exam screen (subject checklist) and the review screen show — pure; safe in client
 * components; tested by the offline gate EXAM-INTAKE-E2. Owner rules (2026-12-04):
 *   - subjects come from the EXISTING pattern (pattern_sections → master SUBJECT); nothing is entered here
 *   - Add / Review / Added, with Update (re-paste one subject; it replaces only that subject in the same draft)
 *   - close matches are decided ONE AT A TIME (an alias changes the master for every exam): bulk + Undo only for
 *     "reuse all exact matches" and "approve all new subtopics"
 *   - a Hindi-language subject needs Hindi names first (TAXONOMY-HINDI-1)
 *   - SECTION-CHOICE-GROUP: sections of one choice group are alternatives (SSC GD: English or Hindi) — the row shows the
 *     group, and the pattern sums count ONE member per group (countedTotals, the pattern intake's rule)
 */
import { countedTotals } from "@/lib/patterns/pattern-intake-contract";
import { choiceLabel } from "@/lib/mocks/choice";

export type SubjectStatus = "NOT_ADDED" | "IN_REVIEW" | "READY_TO_ADD" | "ADDED" | "NEEDS_HINDI";

export interface SubjectInput {
  subjectId: string;
  name: string;
  questions: number | null;
  needsHindi: boolean;
  /** the draft has this subject's SECTION (an earlier paste was added) */
  inDraft: boolean;
  /** the open review of this subject, if any (status REVIEW) */
  openReview: { sessionId: string; undecided: number; outlineOpen: number } | null;
  /** counts of the paste shown in Reused / New to master (the open review, else the last added one) */
  counts: { reused: number; newToMaster: number } | null;
  /** SECTION-CHOICE-GROUP: "English or Hindi" when the section is one of a group's alternatives */
  choiceLabel?: string | null;
}

export interface SubjectRow extends SubjectInput {
  status: SubjectStatus;
  /** what the row's buttons do */
  actions: ("ADD" | "REVIEW" | "VIEW" | "UPDATE")[];
  label: string;
}

export function subjectRow(s: SubjectInput): SubjectRow {
  if (s.openReview) {
    const open = s.openReview.undecided + s.openReview.outlineOpen;
    return open > 0
      ? { ...s, status: "IN_REVIEW", actions: ["REVIEW"], label: `${open} to decide` }
      : { ...s, status: "READY_TO_ADD", actions: ["REVIEW"], label: "Ready to add" };
  }
  if (s.needsHindi && !s.inDraft) return { ...s, status: "NEEDS_HINDI", actions: [], label: "Needs Hindi names first" };
  if (s.inDraft) return { ...s, status: "ADDED", actions: s.needsHindi ? ["VIEW"] : ["VIEW", "UPDATE"], label: "Added" };
  return { ...s, status: "NOT_ADDED", actions: ["ADD"], label: "Not added" };
}

export type PatternSectionSum = { name: string; questions: number | null; marksPerQuestion: number | null; choiceGroup: string | null };

/** the pattern's sums: every normal section + ONE member per choice group (SSC GD: 80 questions / 160 marks) */
export function patternSums(sections: PatternSectionSum[]): { questions: number; marks: number } {
  return countedTotals(sections.map((s) => ({ questions: s.questions ?? 0, marksPerQuestion: s.marksPerQuestion ?? 0, choiceGroup: s.choiceGroup })));
}

/** per section: "English or Hindi" for a group member (the group's members in order), else null */
export function sectionChoiceLabels(sections: PatternSectionSum[]): (string | null)[] {
  return sections.map((s) => (s.choiceGroup ? choiceLabel(sections.filter((x) => x.choiceGroup === s.choiceGroup).map((x) => x.name)) : null));
}

export interface PublishReadiness {
  ready: boolean;
  left: number;
  checks: { key: "SUBJECTS" | "PATTERN_SUMS" | "DRAFT"; ok: boolean; text: string }[];
}

/** "Publish · N subjects left": every subject added and decided; the draft exists. Pattern sums are shown, not enforced here. */
export function publishReadiness(rows: SubjectRow[], draft: { exists: boolean }, sums: { questionsOk: boolean; marksOk: boolean; questions: number; marks: number; paperQuestions: number | null; paperMarks: number | null }): PublishReadiness {
  const left = rows.filter((r) => r.status !== "ADDED").length;
  return {
    ready: draft.exists && rows.length > 0 && left === 0,
    left,
    checks: [
      { key: "DRAFT", ok: draft.exists, text: draft.exists ? "The draft is open" : "Start the draft (the first subject starts it)" },
      { key: "SUBJECTS", ok: left === 0 && rows.length > 0, text: left === 0 ? "Every subject added and decided" : `Every subject added and decided (${left} left)` },
      {
        key: "PATTERN_SUMS",
        ok: sums.questionsOk && sums.marksOk,
        text: `Subject questions and marks add up to the paper (${sums.questions} of ${sums.paperQuestions ?? "?"} questions · ${sums.marks} of ${sums.paperMarks ?? "?"} marks, from the pattern)`,
      },
    ],
  };
}

// ---------------------------------------------------------------- review

export type ItemDecision = "LINK" | "ALIAS" | "APPROVE_NEW" | "IGNORE" | "OUTLINE";
export type MatchKind = "EXACT" | "ALIAS" | "CLOSE" | "NEW" | "NOT_APPLICABLE";

export interface ReviewItemInput {
  id: string;
  parentId: string | null;
  level: "SUBJECT" | "TOPIC" | "SUBTOPIC";
  name: string;
  match: MatchKind;
  matchedNodeId: string | null;
  decision: ItemDecision | null;
  decisionNodeId: string | null;
  outline: string[] | null;
  outlineAction: "REPLACE" | "KEEP" | null;
}

export type ItemState =
  | "ROOT"
  | "WAIT_PARENT"
  | "EXACT"
  | "CLOSE"
  | "NEW"
  | "CONFLICT_OPEN"
  | "CONFLICT_SET"
  | "REUSED"
  | "NEW_APPROVED"
  | "IGNORED";

/** Same rule as the database's fn_syllabus_map__outline_conflict: the master has a non-empty outline and it differs. */
export function outlineConflict(master: string[] | null | undefined, pasted: string[] | null | undefined): boolean {
  if (!pasted || !pasted.length || !master || !master.length) return false;
  return master.length !== pasted.length || master.some((l, i) => l !== pasted[i]);
}

export function itemState(i: ReviewItemInput, parent: ReviewItemInput | undefined, masterOutline: string[] | null): ItemState {
  if (i.level === "SUBJECT") return "ROOT";
  if (i.decision === "IGNORE") return "IGNORED";
  if (i.decision) {
    if (i.decisionNodeId && outlineConflict(masterOutline, i.outline)) return i.outlineAction ? "CONFLICT_SET" : "CONFLICT_OPEN";
    return i.decision === "APPROVE_NEW" ? "NEW_APPROVED" : "REUSED";
  }
  if (!parent || !parent.decision || parent.decision === "IGNORE" || parent.decision === "OUTLINE") return "WAIT_PARENT";
  if (i.match === "EXACT" || i.match === "ALIAS") return "EXACT";
  return i.match === "CLOSE" ? "CLOSE" : "NEW";
}

export interface ReviewModel {
  states: Map<string, ItemState>;
  /** undecided items + shared outlines without Keep / Replace — "Add to exam · N open" */
  open: number;
  /** "Reuse all N exact matches": undecided EXACT items whose parent is decided or in the same batch (parents first) */
  exactIds: string[];
  /** "Approve all N new subtopics": undecided NEW subtopics under a decided topic */
  newSubtopicIds: string[];
  filters: { needsYou: string[]; newItems: string[]; reused: string[] };
  /** the 4 stats on top (same item states as the filters): reused (decided), new to master (approved or pasted NEW and
   *  undecided), close matches still open, shared outlines that would change */
  counts: { reused: number; newToMaster: number; close: number; sharedOutline: number };
}

export function reviewModel(items: ReviewItemInput[], masterOutlines: Map<string, string[]>): ReviewModel {
  const byId = new Map(items.map((i) => [i.id, i]));
  const states = new Map<string, ItemState>();
  const outlineOf = (i: ReviewItemInput) => masterOutlines.get(i.decisionNodeId ?? "") ?? null;
  for (const i of items) states.set(i.id, itemState(i, i.parentId ? byId.get(i.parentId) : undefined, outlineOf(i)));

  // parents first: topics, then subtopics whose topic is decided OR is itself in the batch
  const exact = new Set<string>();
  const decidedParent = (p: ReviewItemInput | undefined) => Boolean(p && p.decision && p.decision !== "IGNORE" && p.decision !== "OUTLINE");
  for (const level of ["TOPIC", "SUBTOPIC"] as const) {
    for (const i of items) {
      if (i.level !== level || i.decision || (i.match !== "EXACT") || !i.matchedNodeId) continue;
      const p = i.parentId ? byId.get(i.parentId) : undefined;
      if (decidedParent(p) || (p && exact.has(p.id))) exact.add(i.id);
    }
  }
  const newSubtopicIds = items.filter((i) => i.level === "SUBTOPIC" && !i.decision && i.match === "NEW" && decidedParent(i.parentId ? byId.get(i.parentId) : undefined)).map((i) => i.id);
  const nonRoot = items.filter((i) => i.level !== "SUBJECT");
  const open = nonRoot.filter((i) => !i.decision || states.get(i.id) === "CONFLICT_OPEN").length;
  const reusedDecision = (i: ReviewItemInput) => i.decision === "LINK" || i.decision === "ALIAS";
  return {
    states,
    open,
    exactIds: [...exact],
    newSubtopicIds,
    filters: {
      // exactly the "N open" of "Add to exam · N open": every undecided item + every shared outline without Keep / Replace
      needsYou: nonRoot.filter((i) => !i.decision || states.get(i.id) === "CONFLICT_OPEN").map((i) => i.id),
      newItems: nonRoot.filter((i) => i.decision === "APPROVE_NEW" || (!i.decision && i.match === "NEW")).map((i) => i.id),
      reused: nonRoot.filter((i) => reusedDecision(i)).map((i) => i.id),
    },
    counts: {
      reused: nonRoot.filter((i) => reusedDecision(i)).length,
      newToMaster: nonRoot.filter((i) => i.decision === "APPROVE_NEW" || (!i.decision && i.match === "NEW")).length,
      close: nonRoot.filter((i) => !i.decision && i.match === "CLOSE").length,
      sharedOutline: nonRoot.filter((i) => states.get(i.id) === "CONFLICT_OPEN" || states.get(i.id) === "CONFLICT_SET").length,
    },
  };
}

/** The lines the paste adds to / drops from the master outline (for the "Current outline / From this answer" compare). */
export function outlineDiff(master: string[], pasted: string[]): { added: Set<string>; removed: Set<string> } {
  const m = new Set(master.map((l) => l.toLowerCase()));
  const p = new Set(pasted.map((l) => l.toLowerCase()));
  return { added: new Set(pasted.filter((l) => !m.has(l.toLowerCase()))), removed: new Set(master.filter((l) => !p.has(l.toLowerCase()))) };
}
