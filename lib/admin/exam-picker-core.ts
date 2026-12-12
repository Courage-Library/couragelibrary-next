/**
 * ADMIN-UX-2 fixes (decision 134): the exam picker's pure logic — search, category filter, grouping, "Recent".
 * No React, no env, no storage access: the gate loads it directly.
 */
export interface PickerExam {
  id: string;
  title: string;
  isActive: boolean;
  categoryId: string | null;
  categoryName: string | null;
  categoryOrder: number;
  /** the exam's address (ADMIN-UX-5): pages whose control submitted the slug keep submitting the slug */
  slug?: string;
}

/** ADMIN-UX-5 (decision 137): the value a page's control submits — the exam id (default) or its slug. */
export type PickerValueKey = "id" | "slug";
export const pickerValue = (e: PickerExam, key: PickerValueKey): string => (key === "slug" ? (e.slug ?? "") : e.id);

/** The exam ↔ category facts the picker groups by (read by lib/admin/exam-picker-list.ts after the page guard). */
export interface PickerMeta {
  slug: string;
  isActive: boolean;
  categoryId: string | null;
  categoryName: string | null;
  categoryOrder: number;
  isInternal: boolean;
}

/**
 * ADMIN-UX-5: a page's own exam list → the picker list. The page decides WHICH exams may be chosen (its list is
 * unchanged); this only adds the category for grouping and drops internal (QA) exams — except the one already selected
 * (a direct link to it still shows it, the ADMIN-UX-2 D3 rule). An exam the meta does not know keeps no category.
 */
export function toPickerExams(
  rows: ReadonlyArray<{ id: string; title: string; isActive?: boolean; slug?: string | null }>,
  meta: ReadonlyMap<string, PickerMeta>,
  keep: string | null | ReadonlyArray<string | null | undefined> = null,
): PickerExam[] {
  const kept = new Set((Array.isArray(keep) ? keep : [keep]).filter((k): k is string => typeof k === "string" && k.length > 0));
  const out: PickerExam[] = [];
  for (const r of rows) {
    const m = meta.get(r.id);
    if (m?.isInternal && !kept.has(r.id)) continue;
    out.push({ id: r.id, title: r.title, isActive: r.isActive ?? m?.isActive ?? false, slug: r.slug ?? m?.slug, categoryId: m?.categoryId ?? null, categoryName: m?.categoryName ?? null, categoryOrder: m?.categoryOrder ?? 0 });
  }
  return out;
}

export interface PickerGroup {
  key: string;
  label: string;
  exams: PickerExam[];
}

export const RECENT_MAX = 5;
export const RECENT_KEY = "cl-admin-recent-exams";
const OTHER = "Other";

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

/** Category chips: the categories that hold at least one exam, in their display order. */
export function pickerCategories(exams: PickerExam[]): Array<{ id: string; name: string }> {
  const seen = new Map<string, { id: string; name: string; order: number }>();
  for (const e of exams) if (e.categoryId && !seen.has(e.categoryId)) seen.set(e.categoryId, { id: e.categoryId, name: e.categoryName ?? OTHER, order: e.categoryOrder });
  return [...seen.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)).map(({ id, name }) => ({ id, name }));
}

/** Exams matching the search (every word, in the title or the category) and the chosen category. */
export function filterExams(exams: PickerExam[], query: string, categoryId: string | null): PickerExam[] {
  const words = norm(query).split(" ").filter(Boolean);
  return exams.filter((e) => {
    if (categoryId && e.categoryId !== categoryId) return false;
    const hay = norm(`${e.title} ${e.categoryName ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Grouped by category (display order), then title; exams without a category go last under "Other". */
export function groupExams(exams: PickerExam[]): PickerGroup[] {
  const groups = new Map<string, PickerGroup & { order: number }>();
  for (const e of exams) {
    const key = e.categoryId ?? "__other";
    if (!groups.has(key)) groups.set(key, { key, label: e.categoryId ? (e.categoryName ?? OTHER) : OTHER, exams: [], order: e.categoryId ? e.categoryOrder : Number.MAX_SAFE_INTEGER });
    groups.get(key)!.exams.push(e);
  }
  return [...groups.values()]
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
    .map(({ key, label, exams: list }) => ({ key, label, exams: [...list].sort((a, b) => a.title.localeCompare(b.title)) }));
}

/** The "Recent" ids, cleaned: strings only, known exams only, no repeats, at most RECENT_MAX. */
export function cleanRecent(raw: unknown, known: Set<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) if (typeof v === "string" && known.has(v) && !out.includes(v)) out.push(v);
  return out.slice(0, RECENT_MAX);
}

/** The id just picked goes first. */
export function pushRecent(list: string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, RECENT_MAX);
}
