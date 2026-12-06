/**
 * OFFICIAL-SECTION-NAMES-1 (owner rule, 6 Dec): students see the exam's OFFICIAL section name, while the section stays
 * linked to the shared master subject (lessons and questions are shared through the master). Example: SSC GD
 * "Elementary Mathematics" → master "Quantitative Aptitude"; SSC CGL's section names equal the master names.
 *
 * Source of truth: pattern_sections.section_name of the exam's ACTIVE patterns (the first by section_order when two
 * tiers share a subject — the rule Practice already used). Pure (no network) so the offline gate can load it.
 * - examSubjectName: a master subject id → the exam's section name (fallback: the master name given).
 * - examSectionTitle: a syllabus SECTION title → the section name, ONLY when the title is exactly the master name of one
 *   of the exam's sections (an intake-built syllabus copies the master name). A hand-written official title is kept.
 * Master names stay in admin and on the shared /learn pages (no exam context).
 */
import { normalizeTaxonomyName } from "@/lib/taxonomy/normalize";

export interface ExamSectionNameRow {
  subjectId: string | null;
  sectionName: string | null;
  sectionOrder: number | null;
  /** the master SUBJECT name (canonical_taxonomy_nodes.name) */
  masterName: string | null;
}

export interface ExamSectionNames {
  bySubject: Map<string, string>;
  /** normalised master name → section name */
  byMasterName: Map<string, string>;
}

export const NO_SECTION_NAMES: ExamSectionNames = { bySubject: new Map(), byMasterName: new Map() };

export function examSectionNames(rows: readonly ExamSectionNameRow[]): ExamSectionNames {
  const best = new Map<string, { name: string; master: string | null; order: number }>();
  for (const r of rows) {
    const name = typeof r.sectionName === "string" ? r.sectionName.trim() : "";
    if (!r.subjectId || !name) continue;
    const order = typeof r.sectionOrder === "number" ? r.sectionOrder : Number.MAX_SAFE_INTEGER;
    const prev = best.get(r.subjectId);
    if (!prev || order < prev.order) best.set(r.subjectId, { name, master: r.masterName, order });
  }
  const bySubject = new Map<string, string>();
  const byMasterName = new Map<string, string>();
  for (const [id, v] of best) {
    bySubject.set(id, v.name);
    const key = normalizeTaxonomyName(v.master);
    if (key && !byMasterName.has(key)) byMasterName.set(key, v.name);
  }
  return { bySubject, byMasterName };
}

export function examSubjectName(names: ExamSectionNames, subjectId: string | null | undefined, fallback: string | null): string | null {
  return (subjectId && names.bySubject.get(subjectId)) || fallback;
}

export function examSectionTitle(names: ExamSectionNames, title: string): string {
  const key = normalizeTaxonomyName(title);
  return (key && names.byMasterName.get(key)) || title;
}

/** The PostgREST select for the rows above (exam_patterns, filtered by exam and is_active by the caller). */
export const EXAM_SECTION_NAMES_SELECT =
  "id, exam_cycles!inner(exam_id), pattern_sections(subject_id, section_name, section_order, master:canonical_taxonomy_nodes!pattern_sections_subject_id_node_fkey(name))";

/** Rows from the select above (defensive: anything malformed is skipped). */
export function sectionNameRows(patterns: unknown): ExamSectionNameRow[] {
  const out: ExamSectionNameRow[] = [];
  for (const p of Array.isArray(patterns) ? patterns : []) {
    const secs = (p as { pattern_sections?: unknown })?.pattern_sections;
    for (const s of Array.isArray(secs) ? secs : []) {
      const m = (s as { master?: unknown }).master;
      const master = Array.isArray(m) ? m[0] : m;
      out.push({
        subjectId: typeof s?.subject_id === "string" ? s.subject_id : null,
        sectionName: typeof s?.section_name === "string" ? s.section_name : null,
        sectionOrder: typeof s?.section_order === "number" ? s.section_order : null,
        masterName: typeof (master as { name?: unknown })?.name === "string" ? (master as { name: string }).name : null,
      });
    }
  }
  return out;
}

/** A syllabus read model (or any node list with kind + title) with its SECTION titles switched to the official names. */
export function withOfficialSectionTitles<T extends { nodes: readonly { kind: string; title: string }[] }>(model: T, names: ExamSectionNames): T {
  if (names.byMasterName.size === 0 || model.nodes.length === 0) return model;
  return { ...model, nodes: model.nodes.map((n) => (n.kind === "SECTION" ? { ...n, title: examSectionTitle(names, n.title) } : n)) };
}
