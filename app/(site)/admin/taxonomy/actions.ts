"use server";


import { guardAdminAction, sanitizeActionResult } from "@/lib/auth/require-admin";
import { revalidatePath, revalidateTag } from "next/cache";
import { LEARN_CACHE_TAG } from "@/services/learning/master-lesson.service";
import {
  TaxonomyService,
  TaxonomyNodeType,
  TaxonomyResult,
  TaxonomyNode,
  TAXONOMY_NODE_TYPES,
  SUBJECT_TYPES,
  SubjectType,
  ALIAS_LANGUAGES,
  AliasLanguage,
} from "@/services/taxonomy/taxonomy.service";
import type { NodeHistoryEntry, NodeUsage } from "@/lib/taxonomy/node-panel";

/* GAP2-1b: every taxonomy mutation goes through TaxonomyService (admin check + audit). */

function done<T>(result: TaxonomyResult<T>): TaxonomyResult<T> {
  if (result.success) revalidatePath("/admin/master-tree");
  return result;
}

export async function createTaxonomyNodeAction(input: {
  parentId: string | null;
  nodeType: string;
  name: string;
  slug?: string;
  description?: string;
  nameHi?: string | null;
  subjectType?: string | null;
}): Promise<TaxonomyResult<TaxonomyNode>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  if (!TAXONOMY_NODE_TYPES.includes(input.nodeType as TaxonomyNodeType)) {
    return { success: false, code: "VALIDATION", error: "Unknown node type." };
  }
  if (input.subjectType && !SUBJECT_TYPES.includes(input.subjectType as SubjectType)) {
    return { success: false, code: "VALIDATION", error: "Unknown subject type." };
  }
  return sanitizeActionResult("createTaxonomyNodeAction", await (done(
    await TaxonomyService.createNode({
      parentId: input.parentId || null,
      nodeType: input.nodeType as TaxonomyNodeType,
      name: input.name,
      slug: input.slug,
      description: input.description,
      nameHi: input.nameHi ?? null,
      subjectType: (input.subjectType as SubjectType) || null,
    })
  )));
}

export async function renameTaxonomyNodeAction(id: string, name: string, slug?: string): Promise<TaxonomyResult<TaxonomyNode>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("renameTaxonomyNodeAction", await (done(await TaxonomyService.renameNode(id, name, slug))));
}

export async function setTaxonomyNodeActiveAction(id: string, isActive: boolean): Promise<TaxonomyResult<TaxonomyNode>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("setTaxonomyNodeActiveAction", await (done(await TaxonomyService.setActive(id, isActive))));
}

export async function reorderTaxonomyNodesAction(parentId: string | null, orderedIds: string[]): Promise<TaxonomyResult<{ updated: number }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("reorderTaxonomyNodesAction", await (done(await TaxonomyService.reorder(parentId, orderedIds))));
}

/* CA-1: master tree — Hindi name / subject type / state code, aliases, same-level move, owner merge. */

export async function updateTaxonomyDetailsAction(id: string, details: { nameHi: string | null; subjectType: string | null; stateCode: string | null }): Promise<TaxonomyResult<TaxonomyNode>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  if (details.subjectType !== null && !SUBJECT_TYPES.includes(details.subjectType as SubjectType)) {
    return { success: false, code: "VALIDATION", error: "Unknown subject type." };
  }
  return sanitizeActionResult(
    "updateTaxonomyDetailsAction",
    done(await TaxonomyService.updateDetails(id, { nameHi: details.nameHi, subjectType: (details.subjectType as SubjectType) || null, stateCode: details.stateCode }))
  );
}

export async function addTaxonomyAliasAction(nodeId: string, alias: string, language: string): Promise<TaxonomyResult<{ id: string }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  if (!ALIAS_LANGUAGES.includes(language as AliasLanguage)) return { success: false, code: "VALIDATION", error: "Alias language must be English or Hindi." };
  return sanitizeActionResult("addTaxonomyAliasAction", done(await TaxonomyService.addAlias(nodeId, alias, language as AliasLanguage)));
}

export async function removeTaxonomyAliasAction(aliasId: string): Promise<TaxonomyResult<{ id: string }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("removeTaxonomyAliasAction", done(await TaxonomyService.removeAlias(aliasId)));
}

export async function moveTaxonomyNodeAction(nodeId: string, newParentId: string, reason?: string): Promise<TaxonomyResult<{ path: string }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("moveTaxonomyNodeAction", done(await TaxonomyService.moveNode(nodeId, newParentId, reason)));
}

export async function mergeTaxonomyNodesAction(
  sourceId: string,
  targetId: string,
  reason: string,
  confirmation: string
): Promise<TaxonomyResult<{ repointed: Record<string, number>; childrenMoved: number }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEC-1B Q1: admin only (owner) */;
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("mergeTaxonomyNodesAction", done(await TaxonomyService.mergeNodes(sourceId, targetId, reason, confirmation)));
}

/** SYLLABUS-UI-1: link a topic to Current Affairs (its content comes from there) or unlink it — admin only; audited. */
export async function setTaxonomyContentSourceAction(id: string, source: string | null): Promise<TaxonomyResult<{ id: string; contentSource: string | null }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SYLLABUS-UI-1: admin only */;
  if (!__auth.ok) return __auth;
  if (source !== null && source !== "CURRENT_AFFAIRS") return { success: false, code: "VALIDATION", error: "Unknown content source." };
  return sanitizeActionResult("setTaxonomyContentSourceAction", done(await TaxonomyService.setContentSource(id, source)));
}

/** CA-7: mark a node internal (legacy catch-all) or not — admin only; audited TAXONOMY_NODE_INTERNAL. */
export async function setTaxonomyNodeInternalAction(id: string, internal: boolean): Promise<TaxonomyResult<TaxonomyNode>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* CA-7: admin only */;
  if (!__auth.ok) return __auth;
  if (typeof internal !== "boolean") return { success: false, code: "VALIDATION", error: "Choose internal or not." };
  const r = done(await TaxonomyService.setInternal(id, internal));
  // the public lesson / exam-topic pages and the sitemap read the flag through the "learn" cache
  if (r.success) revalidateTag(LEARN_CACHE_TAG);
  return sanitizeActionResult("setTaxonomyNodeInternalAction", r);
}

/**
 * ADMIN-UX-10: the selected node's panel data — READ ONLY, admin only (as the page, SEC-1C; staff refused). "usage" =
 * questions + exams (≤ 3 queries, on selection only); "history" = the audit trail (1 query, when History is opened).
 */
export async function loadTaxonomyNodeInfoAction(
  id: string,
  part: "usage" | "history"
): Promise<TaxonomyResult<{ usage: NodeUsage | null; history: NodeHistoryEntry[] | null }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* ADMIN-UX-10: admin only (no allowStaff) */;
  if (!__auth.ok) return __auth;
  if (typeof id !== "string" || !id || (part !== "usage" && part !== "history")) return { success: false, code: "VALIDATION", error: "Choose a node." };
  if (part === "usage") {
    const r = await TaxonomyService.nodeUsage(id);
    return sanitizeActionResult("loadTaxonomyNodeInfoAction", r.success ? { success: true, data: { usage: r.data, history: null } } : r);
  }
  const r = await TaxonomyService.nodeHistory(id);
  return sanitizeActionResult("loadTaxonomyNodeInfoAction", r.success ? { success: true, data: { usage: null, history: r.data } } : r);
}

/** SEO-TOPIC-CANON-1: a topic serves its subtopic's lesson at the topic URL, or stops — admin only; audited. */
export async function setTaxonomyLessonAtTopicAction(id: string, on: boolean): Promise<TaxonomyResult<{ id: string; lessonAtTopic: boolean }>> {
  const __auth = await guardAdminAction({ permission: "taxonomy.manage" }) /* SEO-TOPIC-CANON-1: admin only */;
  if (!__auth.ok) return __auth;
  if (typeof on !== "boolean") return { success: false, code: "VALIDATION", error: "Choose on or off." };
  const r = done(await TaxonomyService.setLessonAtTopic(id, on));
  // the lesson / exam-topic pages, the redirects, the course links and the sitemap read the flag through the "learn" cache
  if (r.success) revalidateTag(LEARN_CACHE_TAG);
  return sanitizeActionResult("setTaxonomyLessonAtTopicAction", r);
}
