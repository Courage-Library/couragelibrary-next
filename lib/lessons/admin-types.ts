/** CA-3: lesson admin view types shared by the server service and the client editor (pure, no data access). */
import type { LessonBlock, LessonMeta } from "@/lib/lessons/blocks";

export interface LessonDocumentRow {
  id: string;
  slug: string;
  title: string;
  documentType: string;
  status: string;
  accessLevel: string;
  currentFormat: string | null;
  currentVersion: number | null;
  hasDraft: boolean;
  /** CA-4: NODE_LESSON documents belong to a master-tree node */
  nodeId: string | null;
  /** CA-4: the translation state: NONE / DRAFT / PUBLISHED / OUTDATED (published, from an older English version) */
  hiState: "NONE" | "DRAFT" | "PUBLISHED" | "OUTDATED";
}

export interface LessonEditorData {
  document: LessonDocumentRow;
  language: "en" | "hi";
  /** the open draft, else the current published lesson, else null (legacy / new) */
  source: "DRAFT" | "PUBLISHED" | "NONE";
  versionId: string | null;
  versionNumber: number | null;
  meta: LessonMeta | null;
  blocks: LessonBlock[] | null;
}

/**
 * ADMIN-UX-9: one row of the Lessons list. Every field comes from ONE batched read (services/lessons/lesson-overview.service.ts),
 * never a query per row. English = the document's own status + its current published version + an open English draft.
 */
export interface LessonListRow {
  id: string;
  title: string;
  /** the master-tree path ("Subject › Topic › Subtopic"); null when the node is not in the active tree */
  topicPath: string | null;
  subjectId: string | null;
  status: string;
  /** the current published version number (null: never published) */
  publishedVersion: number | null;
  /** an open ENGLISH draft */
  hasDraft: boolean;
  hiState: "NONE" | "DRAFT" | "PUBLISHED" | "OUTDATED";
  /** the exams whose published course lists this lesson's node (explicit mappings, the Coverage rule) */
  usedBy: string[];
  /** the newest change of the document or any of its versions */
  updatedAt: string | null;
  /** learning_documents.is_test_content (QA / test lessons: hidden unless "Show test lessons") */
  isTest: boolean;
}

export interface LessonListSubject {
  id: string;
  name: string;
  order: number;
}

export interface LessonListData {
  rows: LessonListRow[];
  subjects: LessonListSubject[];
  /** topics in a published exam course with no servable lesson (the Coverage rule); null when the syllabus could not be read */
  missing: { total: number; bySubject: Record<string, number> } | null;
  /** false when the exam courses could not be read (Used by is then unknown, not empty) */
  examsRead: boolean;
  /** how many requests the batched read made (the gate and the report check: no per-row queries) */
  reads: number;
}

/** ADMIN-UX-9: what the editor shows around the lesson (path, exams, versions); read-only. */
export interface LessonEditorContext {
  slug: string;
  topicPath: string | null;
  usedBy: string[];
  /** the current published version of THIS language (null: not published yet) */
  publishedVersionNumber: number | null;
  /** the number the next publish gets: the open draft's, else the next free number of the document */
  nextVersionNumber: number;
  history: Array<{ versionNumber: number; state: "LIVE" | "EARLIER" | "DRAFT"; at: string | null }>;
}

/** CA-4: a master-tree node a lesson can belong to (active TOPIC / SUBTOPIC / CONCEPT). */
export interface LessonNodeOption {
  id: string;
  name: string;
  nodeType: string;
  path: string;
  documentId: string | null;
  documentStatus: string | null;
}

/** CA-4: the lesson generator for one node. */
export interface LessonGeneratorData {
  context: import("@/lib/prompts/lesson-prompt").LessonPromptContext;
  prompt: string;
  templateVersion: number | null;
  templateSource: "db" | "code";
  documentId: string | null;
  /** LESSON-PROMPT-2: the SIZE rule of the highest weightage among the exams */
  size: { tier: string; minExamples: number; maxExamples: number; quickChecks: number };
}

/** CA-4: the EN | HI translation screen. */
export interface LessonTranslationData {
  documentId: string;
  slug: string;
  /** the current published English master (null: publish English first) */
  en: { versionId: string; versionNumber: number; meta: LessonMeta; blocks: LessonBlock[] } | null;
  /** the open HI draft, else the current published HI version */
  hi: { versionId: string; versionNumber: number; source: "DRAFT" | "PUBLISHED"; meta: LessonMeta; blocks: LessonBlock[]; outdated: boolean } | null;
  prompt: string | null;
  templateVersion: number | null;
}
