/**
 * ADMIN-UX-10: the Master tree's node panel — shared types and pure helpers (no data access; safe in client components).
 * The service (TaxonomyService.nodeUsage / nodeHistory) fills NodeUsage / NodeHistoryEntry; the screen and the
 * ADMIN-UX-10 gate use the helpers below, so the definitions live in one place.
 */

import type { TaxonomyNodeType, TaxonomyTreeNode } from "@/services/taxonomy/taxonomy.rules";

/** One exam that uses the node: its own mapping (NODE) or a mapping on an ancestor (ANCESTOR), PUBLISHED or DRAFT. */
export interface NodeUsageExam {
  examTitle: string;
  versionNumber: number | null;
  status: "PUBLISHED" | "DRAFT";
  via: "NODE" | "ANCESTOR";
}

export interface NodeUsage {
  nodeId: string;
  /** questions filed on this node — a TOPIC (canonical_topic_id) or a SUBTOPIC (subtopic_id) only; null = this level has no question column */
  questions: number | null;
  exams: NodeUsageExam[];
}

export interface NodeHistoryEntry {
  id: string;
  action: string;
  actor: string;
  at: string;
  reason: string | null;
}

/** Levels whose questions are counted (questions.canonical_topic_id / questions.subtopic_id). Subject / concept: none. */
export const QUESTION_COUNT_LEVELS: readonly TaxonomyNodeType[] = ["TOPIC", "SUBTOPIC"];

export function hasQuestionColumn(nodeType: TaxonomyNodeType): boolean {
  return QUESTION_COUNT_LEVELS.includes(nodeType);
}

/** ADMIN-UX-10 §3: "missing a Hindi name" = an active, non-internal topic or subtopic whose name_hi is empty (null). */
export function missingHindiName(n: Pick<TaxonomyTreeNode, "nodeType" | "isActive" | "isInternal" | "nameHi">): boolean {
  return (n.nodeType === "TOPIC" || n.nodeType === "SUBTOPIC") && n.isActive && !n.isInternal && !n.nameHi;
}

export type LessonState = "DRAFT" | "PUBLISHED" | null;

/** ADMIN-UX-10 §3: "has a lesson" = a PUBLISHED node lesson; a draft is shown as a draft, never counted. */
export function hasPublishedLesson(state: LessonState | undefined): boolean {
  return state === "PUBLISHED";
}

/** Inactive and merged nodes are hidden unless the "Inactive" filter is on. */
export function hiddenByDefault(n: Pick<TaxonomyTreeNode, "isActive" | "mergedInto">): boolean {
  return !n.isActive || Boolean(n.mergedInto);
}

/** The audit action names as owner words (unknown actions show as they are). */
export const HISTORY_LABELS: Record<string, string> = {
  TAXONOMY_NODE_CREATE: "Created",
  TAXONOMY_NODE_RENAME: "Renamed",
  TAXONOMY_NODE_DETAILS: "Names or details changed",
  TAXONOMY_NODE_DEACTIVATE: "Made inactive",
  TAXONOMY_NODE_REACTIVATE: "Made active again",
  TAXONOMY_NODE_INTERNAL: "Internal flag changed",
  TAXONOMY_NODE_LESSON_AT_TOPIC: "Lesson URL changed",
  TAXONOMY_NODE_MOVE: "Moved",
  TAXONOMY_NODE_MERGE: "Merged",
  TAXONOMY_ALIAS_ADD: "Alias added",
  TAXONOMY_ALIAS_REMOVE: "Alias removed",
  TAXONOMY_NODE_CONTENT_SOURCE: "Content source changed",
  TAXONOMY_NODE_UPDATE: "Updated",
  TAXONOMY_OUTLINE_SET: "Lesson outline set",
  TAXONOMY_OUTLINE_CLEAR: "Lesson outline cleared",
};

/** Child counts by level (all descendants, active only) — the panel's counts for a subject or a concept. */
export function descendantCounts(node: TaxonomyTreeNode): { topics: number; subtopics: number; concepts: number } {
  const out = { topics: 0, subtopics: 0, concepts: 0 };
  const walk = (list: TaxonomyTreeNode[]) =>
    list.forEach((c) => {
      if (c.isActive) {
        if (c.nodeType === "TOPIC") out.topics++;
        else if (c.nodeType === "SUBTOPIC") out.subtopics++;
        else if (c.nodeType === "CONCEPT") out.concepts++;
      }
      walk(c.children);
    });
  walk(node.children);
  return out;
}
