/**
 * ADMIN-UX-3 (owner, Design System v2): the /admin/exams list — its row shape, the URL filters and the sort. Pure; safe
 * everywhere (the server-only read lives in lib/admin/exams-list.ts). Filtering happens on the SERVER from the GET
 * params, so the page works without JavaScript and internal (QA) exams never reach the browser unless asked for.
 *
 *   ?status=live|draft   the All / Live / Draft switch (anything else = All)
 *   ?q=…                 search: exam name, address (/exams/<slug>) or conducting body; case-insensitive
 *   ?category=<id>       one exam category (exam_categories.id)
 *   ?internal=1          also show internal (QA) exams — exams whose category is_internal (ADMIN-DRAFT-EXAMS rule)
 *
 * Sort: live first, then category (display order, then name), then exam name.
 */

export type ExamStatusFilter = "all" | "live" | "draft";

export interface ExamListFilters {
  status: ExamStatusFilter;
  q: string;
  category: string;
  internal: boolean;
}

/** Setup values; null = could not be read (shown as "—", never as a wrong number). */
export interface ExamSetup {
  pattern: boolean | null;
  syllabus: boolean | null;
  questions: number | null;
  mocks: number | null;
}

export interface ExamListRow {
  id: string;
  title: string;
  slug: string;
  isActive: boolean;
  isInternal: boolean;
  category: { id: string | null; name: string; order: number };
  body: { id: string; name: string; logoPath: string | null; logoAlt: string | null };
  logoOverridePath: string | null;
  logoOverrideAlt: string | null;
  cycle: { id: string; year: number } | null;
  guides: number;
  setup: ExamSetup;
}

export interface CategoryOption {
  id: string;
  name: string;
}

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));

/** The filters from the page's search params; unknown values fall back to the defaults (internal OFF). */
export function parseExamFilters(sp: Record<string, string | string[] | undefined> | null | undefined): ExamListFilters {
  const p = sp ?? {};
  const status = first(p.status).toLowerCase();
  return {
    status: status === "live" || status === "draft" ? status : "all",
    q: first(p.q).trim().slice(0, 120),
    category: /^[0-9a-f-]{36}$/i.test(first(p.category)) ? first(p.category).toLowerCase() : "",
    internal: first(p.internal) === "1",
  };
}

/** /admin/exams?… for these filters (defaults left out, so the plain address means "all, internal hidden"). */
export function examsHref(f: ExamListFilters, patch: Partial<ExamListFilters> = {}): string {
  const n = { ...f, ...patch };
  const u = new URLSearchParams();
  if (n.status !== "all") u.set("status", n.status);
  if (n.q) u.set("q", n.q);
  if (n.category) u.set("category", n.category);
  if (n.internal) u.set("internal", "1");
  const s = u.toString();
  return s ? `/admin/exams?${s}` : "/admin/exams";
}

const matches = (r: ExamListRow, q: string) => {
  if (!q) return true;
  const n = q.toLowerCase();
  return r.title.toLowerCase().includes(n) || r.slug.toLowerCase().includes(n) || `/exams/${r.slug}`.includes(n) || r.body.name.toLowerCase().includes(n);
};

/** Every filter except the status switch (its counts are taken from this set). */
export function baseFilter(rows: ExamListRow[], f: ExamListFilters): ExamListRow[] {
  return rows.filter((r) => (f.internal || !r.isInternal) && (!f.category || r.category.id === f.category) && matches(r, f.q));
}

export function statusCounts(rows: ExamListRow[]): Record<ExamStatusFilter, number> {
  const live = rows.filter((r) => r.isActive).length;
  return { all: rows.length, live, draft: rows.length - live };
}

export function sortExams(rows: ExamListRow[]): ExamListRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(b.isActive) - Number(a.isActive) ||
      a.category.order - b.category.order ||
      a.category.name.localeCompare(b.category.name) ||
      a.title.localeCompare(b.title),
  );
}

/** The rows the table shows, and the switch counts. */
export function applyExamFilters(rows: ExamListRow[], f: ExamListFilters): { rows: ExamListRow[]; counts: Record<ExamStatusFilter, number> } {
  const base = baseFilter(rows, f);
  const shown = f.status === "all" ? base : base.filter((r) => (f.status === "live" ? r.isActive : !r.isActive));
  return { rows: sortExams(shown), counts: statusCounts(base) };
}

/** The category filter's choices: categories that have an exam in view (internal ones only while shown). */
export function categoryChoices(rows: ExamListRow[], internal: boolean): CategoryOption[] {
  const seen = new Map<string, { name: string; order: number }>();
  for (const r of rows) if (r.category.id && (internal || !r.isInternal)) seen.set(r.category.id, { name: r.category.name, order: r.category.order });
  return [...seen.entries()].sort((a, b) => a[1].order - b[1].order || a[1].name.localeCompare(b[1].name)).map(([id, c]) => ({ id, name: c.name }));
}
