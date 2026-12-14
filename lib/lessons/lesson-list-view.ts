/**
 * ADMIN-UX-9 (Admin › Content › Lessons, approved design, decision 145) — pure view logic for the Lessons list. No React, no env:
 * the offline gate loads it directly.
 *   - subject pill tabs: "All" + every master-tree subject that has a lesson, in master order, with counts
 *   - four counts: Published · Drafts · Need Hindi · Topics without a lesson (the Coverage number, links there)
 *   - chips All / Draft / Published / Needs Hindi / Archived + search (lesson name, topic path, exam)
 *   - test lessons (learning_documents.is_test_content) are left out unless "Show test lessons" is on
 *   - English / Hindi square tags; Used by; Updated in India time
 */
import type { LessonListRow, LessonListSubject } from "./admin-types";

export type LessonFilter = "all" | "draft" | "published" | "needs-hindi" | "archived";

export const LESSON_FILTERS: ReadonlyArray<{ key: LessonFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "draft", label: "Draft" },
  { key: "published", label: "Published" },
  { key: "needs-hindi", label: "Needs Hindi" },
  { key: "archived", label: "Archived" },
];

export const ALL_SUBJECTS = "all";
export const LESSON_PAGE_ROWS = 25;

export const isPublished = (r: LessonListRow) => r.status === "PUBLISHED";
export const isDraft = (r: LessonListRow) => r.status !== "ARCHIVED" && (r.hasDraft || r.status === "DRAFT");
export const isArchived = (r: LessonListRow) => r.status === "ARCHIVED";
/** a published lesson whose Hindi is not published for its current English (none, a draft, or outdated) */
export const needsHindi = (r: LessonListRow) => isPublished(r) && r.hiState !== "PUBLISHED";

const MATCH: Record<LessonFilter, (r: LessonListRow) => boolean> = {
  all: () => true,
  draft: isDraft,
  published: isPublished,
  "needs-hindi": needsHindi,
  archived: isArchived,
};

/** Test lessons only when asked for. */
export function visibleRows(rows: LessonListRow[], showTest: boolean): LessonListRow[] {
  return showTest ? rows : rows.filter((r) => !r.isTest);
}

export function inSubject(rows: LessonListRow[], subject: string): LessonListRow[] {
  return subject === ALL_SUBJECTS ? rows : rows.filter((r) => r.subjectId === subject);
}

/** "All" first, then each subject that has at least one (visible) lesson, in master order. */
export function subjectTabs(rows: LessonListRow[], subjects: LessonListSubject[]): Array<{ key: string; label: string; count: number }> {
  const count = new Map<string, number>();
  for (const r of rows) if (r.subjectId) count.set(r.subjectId, (count.get(r.subjectId) ?? 0) + 1);
  const tabs = [...subjects]
    .filter((s) => (count.get(s.id) ?? 0) > 0)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map((s) => ({ key: s.id, label: s.name, count: count.get(s.id) ?? 0 }));
  return [{ key: ALL_SUBJECTS, label: "All", count: rows.length }, ...tabs];
}

export function filterCounts(rows: LessonListRow[]): Record<LessonFilter, number> {
  const out = { all: 0, draft: 0, published: 0, "needs-hindi": 0, archived: 0 } as Record<LessonFilter, number>;
  for (const f of LESSON_FILTERS) out[f.key] = rows.filter(MATCH[f.key]).length;
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Chip + search; master order (topic path, then name). */
export function filterLessons(rows: LessonListRow[], filter: LessonFilter, query: string): LessonListRow[] {
  const q = norm(query);
  return rows
    .filter(MATCH[filter])
    .filter((r) => !q || norm([r.title, r.topicPath ?? "", ...r.usedBy].join(" ")).includes(q))
    .sort((a, b) => (a.topicPath ?? "￿").localeCompare(b.topicPath ?? "￿") || a.title.localeCompare(b.title));
}

/** The four counts for the subject tab (test lessons follow the toggle; the missing topics follow the subject). */
export function listStats(rows: LessonListRow[], missing: { total: number; bySubject: Record<string, number> } | null, subject: string) {
  return {
    published: rows.filter(isPublished).length,
    drafts: rows.filter(isDraft).length,
    needHindi: rows.filter(needsHindi).length,
    missingTopics: missing === null ? null : subject === ALL_SUBJECTS ? missing.total : (missing.bySubject[subject] ?? 0),
  };
}

export type TagTone = "published" | "draft" | "outdated" | "none" | "archived";
export interface Tag {
  label: string;
  tone: TagTone;
}

/** English column: the published version, an open draft, or why there is none. */
export function englishTags(r: LessonListRow): Tag[] {
  if (isArchived(r)) return [{ label: "Archived", tone: "archived" }];
  const out: Tag[] = [];
  if (r.publishedVersion !== null && isPublished(r)) out.push({ label: `Published v${r.publishedVersion}`, tone: "published" });
  if (r.hasDraft || r.status === "DRAFT") out.push({ label: "Draft", tone: "draft" });
  if (!out.length) out.push({ label: "Not written", tone: "none" });
  return out;
}

/** Hindi column. */
export function hindiTag(r: LessonListRow): Tag {
  if (r.hiState === "PUBLISHED") return { label: "Published", tone: "published" };
  if (r.hiState === "DRAFT") return { label: "Draft", tone: "draft" };
  if (r.hiState === "OUTDATED") return { label: "Outdated", tone: "outdated" };
  return { label: "Not started", tone: "none" };
}

/** "SSC CGL, SSC CHSL +2"; "Not in a course" when no published course lists the topic. */
export function usedByLabel(exams: string[], shown = 2): string {
  if (!exams.length) return "Not in a course";
  return exams.length <= shown ? exams.join(", ") : `${exams.slice(0, shown).join(", ")} +${exams.length - shown}`;
}
