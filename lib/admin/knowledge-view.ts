/**
 * ADMIN-UX-6 · Exam knowledge redesign (owner decision 139, approved design admin-knowledge-v2) — the pure rules behind the
 * Knowledge screens: plain-language labels, the document step bar and its ONE next action, the 10-point review checklist,
 * the document's own sources (payload, URL-checked), India-time dates and the old-URL map. No React, no server code: the
 * pages, the approve action and the ADMIN-UX-6 gate all use these same functions.
 *
 * Nothing here decides who may do what (every page and action keeps its own guard) or which status change is allowed
 * (the service decides; this file only chooses which button to show).
 */
import { isSafeUrl } from "@/lib/content/safe-url";

// ------------------------------------------------------------------ routes

export const KNOWLEDGE_BASE = "/admin/knowledge";
export const KNOWLEDGE_ROUTES = {
  modules: KNOWLEDGE_BASE,
  write: `${KNOWLEDGE_BASE}/write`,
  queue: `${KNOWLEDGE_BASE}/queue`,
} as const;

export const docHref = (versionId: string) => `${KNOWLEDGE_BASE}/${encodeURIComponent(versionId)}`;

const UUIDISH = /^[0-9a-f-]{8,64}$/i;
/** an id we put into a URL path / query: hex + dashes only (the DB ids are UUIDs); anything else is dropped */
export const cleanId = (v: unknown): string | null => (typeof v === "string" && UUIDISH.test(v.trim()) ? v.trim() : null);
const MODULE_KEY = /^[A-Z][A-Z_]{1,40}$/;
export const cleanModuleKey = (v: unknown): string | null => (typeof v === "string" && MODULE_KEY.test(v) ? v : null);

export function writeHref(p: { examId?: string | null; cycleId?: string | null; moduleKey?: string | null }): string {
  const q = new URLSearchParams();
  const e = cleanId(p.examId);
  const c = cleanId(p.cycleId);
  const m = cleanModuleKey(p.moduleKey);
  if (e) q.set("examId", e);
  if (c) q.set("cycleId", c);
  if (m) q.set("moduleKey", m);
  const s = q.toString();
  return s ? `${KNOWLEDGE_ROUTES.write}?${s}` : KNOWLEDGE_ROUTES.write;
}

export function modulesHref(p: { examId?: string | null; cycleId?: string | null }): string {
  const q = new URLSearchParams();
  const e = cleanId(p.examId);
  const c = cleanId(p.cycleId);
  if (e) q.set("examId", e);
  if (c) q.set("cycleId", c);
  const s = q.toString();
  return s ? `${KNOWLEDGE_ROUTES.modules}?${s}` : KNOWLEDGE_ROUTES.modules;
}

/**
 * The old /admin/exams/knowledge URL (incl. ?tab= deep links) → the new page. Every old link keeps working:
 *   (none) / DASHBOARD / EXAMS → Modules (examId, cycleId kept) · AUTHORING → Write (examId, cycleId, moduleKey kept)
 *   mode=EDIT&versionId / tab=REVIEW&versionId → the document page · DRAFTS / REVIEW (no version) → Queue
 */
export function legacyKnowledgeTarget(params: Record<string, string | string[] | undefined>): string {
  const one = (k: string) => {
    const v = params[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const tab = (one("tab") || "").toUpperCase();
  const versionId = cleanId(one("versionId"));
  const mode = (one("mode") || "").toUpperCase();
  if (versionId && (mode === "EDIT" || tab === "REVIEW" || tab === "AUTHORING" || tab === "DRAFTS")) return docHref(versionId);
  if (tab === "AUTHORING") return writeHref({ examId: one("examId"), cycleId: one("cycleId"), moduleKey: one("moduleKey") });
  if (tab === "DRAFTS" || tab === "REVIEW") return KNOWLEDGE_ROUTES.queue;
  if (one("moduleKey") && one("examId")) return writeHref({ examId: one("examId"), cycleId: one("cycleId"), moduleKey: one("moduleKey") });
  return modulesHref({ examId: one("examId"), cycleId: one("cycleId") });
}

// ------------------------------------------------------------------ dates (India time)

const IST = "Asia/Kolkata";
const valid = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** "13 Dec, 08:21" (India time; hourCycle h23 so just after midnight is 00:05, never 24:05) */
export function istDateTime(iso: string | null | undefined): string {
  const d = valid(iso);
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: IST }).format(d);
}
/** "13 Dec" (India time) */
export function istDay(iso: string | null | undefined): string {
  const d = valid(iso);
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: IST }).format(d);
}
/** "13 Dec 2026" (India time) */
export function istDayYear(iso: string | null | undefined): string {
  const d = valid(iso);
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST }).format(d);
}

// ------------------------------------------------------------------ plain-language labels

/** where a version came from — never "EXTERNAL_IMPORT" / "AI_GENERATED" on screen */
export function authorLabel(authorType: string | null | undefined): string {
  const a = (authorType || "").toUpperCase();
  if (a.includes("AI") || a.includes("IMPORT") || a.includes("EXTERNAL")) return "AI answer";
  if (a.includes("HUMAN") || a.includes("ADMIN") || a.includes("MANUAL")) return "Written here";
  return "AI answer";
}

export type DocStage = "DRAFT" | "REVIEW" | "APPROVED" | "PREVIEW_BUILT" | "PUBLISHED" | "REJECTED";

export interface VersionLike {
  review_status?: string | null;
  is_published?: boolean | null;
  compiled_mdx?: string | null;
  hasCompiledMdx?: boolean;
}

/** the stage of one version, from its stored status (same reading as the service's presentation status) */
export function docStage(v: VersionLike | null | undefined): DocStage {
  if (!v) return "DRAFT";
  const s = (v.review_status || "").toUpperCase();
  if (v.is_published || s === "PUBLISHED" || s === "SUPERSEDED") return "PUBLISHED";
  if (s === "APPROVED") return v.compiled_mdx || v.hasCompiledMdx ? "PREVIEW_BUILT" : "APPROVED";
  if (s === "IN_REVIEW") return "REVIEW";
  if (s === "REJECTED") return "REJECTED";
  return "DRAFT"; // DRAFT, AI_GENERATED, STRUCTURALLY_VALID
}

export type ChipKind = "published" | "review" | "approved" | "draft" | "none" | "rejected";
export const STAGE_LABEL: Record<DocStage, string> = {
  DRAFT: "Draft",
  REVIEW: "In review",
  APPROVED: "Approved",
  PREVIEW_BUILT: "Ready to publish",
  PUBLISHED: "Published",
  REJECTED: "Rejected",
};
export const STAGE_CHIP: Record<DocStage, ChipKind> = {
  DRAFT: "draft",
  REVIEW: "review",
  APPROVED: "approved",
  PREVIEW_BUILT: "approved",
  PUBLISHED: "published",
  REJECTED: "rejected",
};

export const STEPS = ["Draft", "Review", "Approved", "Preview built", "Published"] as const;
const STAGE_INDEX: Record<DocStage, number> = { DRAFT: 0, REJECTED: 0, REVIEW: 1, APPROVED: 2, PREVIEW_BUILT: 3, PUBLISHED: 4 };

/** the step bar: steps before the current one are done; Published shows every step done */
export function stepBar(stage: DocStage): Array<{ label: string; state: "done" | "current" | "todo" }> {
  const at = STAGE_INDEX[stage];
  return STEPS.map((label, i) => ({ label, state: stage === "PUBLISHED" || i < at ? "done" : i === at ? "current" : "todo" }));
}

export type NextAction = "SUBMIT" | "APPROVE" | "BUILD_PREVIEW" | "PUBLISH" | "NEW_REVISION" | null;
/**
 * The ONE blue primary for the stage (the approved design: Draft → "Submit for review" (+ Save); Review → "Approve"
 * (+ Request changes); Approved → "Build preview"; Preview built → "Publish…" (always through its confirm); Published →
 * "New revision". A superseded (older published) version has no primary: it is history.
 */
export function nextAction(stage: DocStage, opts: { isCurrentPublished?: boolean } = {}): NextAction {
  switch (stage) {
    case "DRAFT":
      return "SUBMIT";
    case "REVIEW":
      return "APPROVE";
    case "APPROVED":
      return "BUILD_PREVIEW";
    case "PREVIEW_BUILT":
      return "PUBLISH";
    case "PUBLISHED":
      return opts.isCurrentPublished === false ? null : "NEW_REVISION";
    default:
      return null;
  }
}
export const ACTION_LABEL: Record<Exclude<NextAction, null>, string> = {
  SUBMIT: "Submit for review",
  APPROVE: "Approve",
  BUILD_PREVIEW: "Build preview",
  PUBLISH: "Publish…",
  NEW_REVISION: "New revision",
};

// ------------------------------------------------------------------ Modules tab

export interface ModuleLike {
  moduleKey: string;
  title: string;
  isCycleSpecific: boolean;
  applicability: string;
  status: string;
  versionId?: string;
  versionNumber?: number;
  lastUpdated?: string;
}
export type ModuleRowKind = "published" | "progress" | "notStarted" | "needsCycle" | "notApplicable";
export interface ModuleRow {
  key: string;
  title: string;
  appliesTo: string;
  kind: ModuleRowKind;
  label: string;
  chip: ChipKind;
  updated: string;
  action: "open" | "write" | "addCycle" | "none";
  versionId: string | null;
}

/** one Modules row: "Needs a cycle" (+ Add cycle) instead of "Requires cycle / Blocked"; plain status words */
export function moduleRow(m: ModuleLike): ModuleRow {
  const base = { key: m.moduleKey, title: m.title, appliesTo: m.isCycleSpecific ? "One cycle" : "All cycles", versionId: m.versionId ?? null, updated: m.lastUpdated ? istDay(m.lastUpdated) : "—" };
  if (m.applicability === "REQUIRES_CYCLE") return { ...base, kind: "needsCycle", label: "Needs a cycle", chip: "none", action: "addCycle", updated: "—" };
  if (m.applicability === "NOT_APPLICABLE") return { ...base, kind: "notApplicable", label: "Not for this exam", chip: "none", action: "none", updated: "—" };
  const v = m.versionNumber ? ` v${m.versionNumber}` : "";
  switch (m.status) {
    case "PUBLISHED":
      return { ...base, kind: "published", label: `Published${v}`, chip: "published", action: "open" };
    case "COMPILED":
      return { ...base, kind: "progress", label: "Ready to publish", chip: "approved", action: "open" };
    case "APPROVED":
      return { ...base, kind: "progress", label: "Approved", chip: "approved", action: "open" };
    case "IN_REVIEW":
      return { ...base, kind: "progress", label: "In review", chip: "review", action: "open" };
    case "DRAFT":
    case "AI_RESPONSE_PENDING":
      return { ...base, kind: "progress", label: "Draft", chip: "draft", action: m.versionId ? "open" : "write" };
    case "BLOCKED":
      return { ...base, kind: "needsCycle", label: "Needs a cycle", chip: "none", action: "addCycle", updated: "—" };
    default:
      return { ...base, kind: "notStarted", label: "Not started", chip: "none", action: "write", updated: "—" };
  }
}

export function moduleCounts(rows: ModuleRow[]) {
  const n = (k: ModuleRowKind) => rows.filter((r) => r.kind === k).length;
  return { all: rows.length, published: n("published"), progress: n("progress"), notStarted: n("notStarted"), needsCycle: n("needsCycle") };
}

// ------------------------------------------------------------------ Queue tab

export type QueueFilter = "ALL" | "DRAFT" | "REVIEW" | "APPROVED" | "READY";
export const QUEUE_FILTERS: Array<{ key: QueueFilter; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "DRAFT", label: "Draft" },
  { key: "REVIEW", label: "In review" },
  { key: "APPROVED", label: "Approved" },
  { key: "READY", label: "Ready to publish" },
];
export function queueKind(stage: DocStage): QueueFilter {
  return stage === "REVIEW" ? "REVIEW" : stage === "APPROVED" ? "APPROVED" : stage === "PREVIEW_BUILT" ? "READY" : "DRAFT";
}
/** only a draft can be deleted (the service refuses everything else; the ⋯ menu offers it only for drafts) */
export function canDeleteDraft(reviewStatus: string | null | undefined, isPublished: boolean | null | undefined): boolean {
  const s = (reviewStatus || "").toUpperCase();
  return !isPublished && (s === "DRAFT" || s === "AI_GENERATED");
}

// ------------------------------------------------------------------ the 10-point review checklist

export const CHECKLIST_ITEMS = [
  { id: "c1", label: "Exam and conducting organisation are correct" },
  { id: "c2", label: "Cycle matches the official notice (if any)" },
  { id: "c3", label: "All official dates checked" },
  { id: "c4", label: "Eligibility (age, education, relaxations) checked" },
  { id: "c5", label: "Fees and fee exemptions checked" },
  { id: "c6", label: "Vacancies, posts and pay levels checked" },
  { id: "c7", label: "Exam pattern (stages, time, marks, negative marking) checked" },
  { id: "c8", label: "No invented links, dates or posts" },
  { id: "c9", label: "Language clear for students" },
  { id: "c10", label: "Every source opened and checked" },
] as const;
export const CHECKLIST_IDS: readonly string[] = CHECKLIST_ITEMS.map((i) => i.id);

/** exactly the 10 known points, each once, nothing else (the approve action refuses anything less) */
export function isCompleteChecklist(ids: unknown): ids is string[] {
  if (!Array.isArray(ids) || ids.length !== CHECKLIST_IDS.length) return false;
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string" || !CHECKLIST_IDS.includes(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return seen.size === CHECKLIST_IDS.length;
}

/** "Mark all 10 as checked…": the button turns on only with the "I have checked all 10 points myself" tick */
export const canBulkCheck = (confirmTicked: boolean) => confirmTicked === true;

// ------------------------------------------------------------------ the document

/** the five validation gates in plain words (the gates themselves are unchanged) */
export const GATE_LABELS = [
  { key: "gate1_schema", label: "Format" },
  { key: "gate2_target", label: "Right exam & cycle" },
  { key: "gate3_security", label: "Safe content" },
  { key: "gate4_provenance", label: "Sources" },
  { key: "gate5_domain", label: "Facts & syllabus" },
] as const;

export interface DocSource {
  title: string;
  authority: string;
  /** null when the payload URL is missing or not safe — shown as text, never as a link */
  href: string | null;
  rawUrl: string;
  publishedDate: string | null;
}

/**
 * The DOCUMENT's own sources (structured_payload.officialSources) — bug fix: the old "Official Sources (N)" counted the
 * exam-wide source registry instead. Every URL goes through isSafeUrl; an unsafe one is kept as text, never linked.
 */
export function docSources(payload: unknown): DocSource[] {
  const list = payload && typeof payload === "object" ? (payload as { officialSources?: unknown }).officialSources : null;
  if (!Array.isArray(list)) return [];
  return list
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s) => {
      const raw = String(s.url ?? s.sourceUrl ?? "").trim();
      return {
        title: String(s.title ?? "").trim() || "Untitled source",
        authority: String(s.issuingAuthority ?? s.authorityName ?? "").trim(),
        href: isSafeUrl(raw) ? raw : null,
        rawUrl: raw,
        publishedDate: typeof s.publishedDate === "string" && s.publishedDate ? s.publishedDate : null,
      };
    });
}

/** a link's short text: host + path, no scheme ("bsf.gov.in/…/act.pdf") */
export function shortUrl(href: string): string {
  try {
    const u = new URL(href);
    const p = u.pathname.length > 24 ? `/…${u.pathname.slice(-18)}` : u.pathname === "/" ? "" : u.pathname;
    return `${u.host}${p}`;
  } catch {
    return href;
  }
}

/**
 * The document's name — bug fix: the header showed the code ("EXAM_OVERVIEW") because the detail query has no title.
 * Order: the payload title, then the module's registry name, then a plain fallback. Never the raw module key.
 */
export function docTitle(payloadTitle: unknown, registryName: string | null | undefined): string {
  if (typeof payloadTitle === "string" && payloadTitle.trim()) return payloadTitle.trim();
  if (registryName && registryName.trim()) return registryName.trim();
  return "Exam guide";
}

/** the canonical slug — bug fix: the header read document.slug, the query returns canonical_slug */
export function docSlug(doc: { canonical_slug?: string | null; slug?: string | null } | null | undefined): string | null {
  const s = doc?.canonical_slug ?? doc?.slug ?? null;
  return s && String(s).trim() ? String(s).trim() : null;
}

/** sections of the payload, for the Content tab (markdown is rendered by ExamMdxArticleRenderer only) */
export function docSections(payload: unknown): Array<{ heading: string; body: string; callouts: Array<{ variant: string; title: string; body: string }> }> {
  const list = payload && typeof payload === "object" ? (payload as { contentSections?: unknown }).contentSections : null;
  if (!Array.isArray(list)) return [];
  return list
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s) => ({
      heading: String(s.heading ?? s.title ?? "").trim(),
      body: typeof s.bodyMarkdown === "string" ? s.bodyMarkdown : "",
      callouts: Array.isArray(s.calloutNotes)
        ? (s.calloutNotes as Array<Record<string, unknown>>).filter((c) => c && typeof c === "object").map((c) => ({ variant: String(c.variant ?? "INFO"), title: String(c.title ?? ""), body: String(c.body ?? "") }))
        : [],
    }));
}

/** a section as markdown for the shared renderer: "### heading" + body + callouts as blockquotes */
export function sectionMarkdown(s: { heading: string; body: string; callouts: Array<{ title: string; body: string }> }): string {
  const parts: string[] = [];
  if (s.heading) parts.push(`### ${s.heading}`);
  if (s.body) parts.push(s.body);
  for (const c of s.callouts) parts.push(`> **${c.title || "Note"}** — ${c.body}`);
  return parts.join("\n\n");
}
