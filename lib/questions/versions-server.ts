import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { validAnswerKey } from "@/lib/questions/answer-key";
import type { VersionSnapshot } from "@/lib/questions/correction-core";
import { questionImageSrc } from "@/lib/images/question-image";
import { SOURCE_TAG_COLUMNS, sourceTag } from "@/lib/questions/past-paper";

/**
 * MISTAKE-VERSION-1: version snapshots read server-side (service role — students cannot read question_answers). Server
 * code only (no "server-only" import so offline gates can load the services; never imported by a client component). Callers
 * prove ownership first (the student's own vault row / attempt / drill). A failed read returns an empty map: the page
 * then shows the answered version only, never a guessed "current" one.
 */
const SELECT = "id, question_id, question_text, question_image_url, is_current, question_options(id, option_key, option_text, option_image_url, order_index), question_answers(correct_option_key, explanation_md)";

type Row = {
  id: string;
  question_id: string;
  question_text: string;
  question_image_url: string | null;
  is_current: boolean;
  question_options: Array<{ id: string; option_key: string; option_text: string; option_image_url: string | null; order_index: number | null }> | null;
  question_answers: { correct_option_key: string | null; explanation_md: string | null } | Array<{ correct_option_key: string | null; explanation_md: string | null }> | null;
};

function toSnapshot(r: Row): VersionSnapshot {
  const ans = Array.isArray(r.question_answers) ? r.question_answers[0] : r.question_answers;
  return {
    id: r.id,
    questionText: r.question_text,
    imageUrl: questionImageSrc(r.question_image_url),
    options: [...(r.question_options ?? [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)).map((o) => ({ id: o.id, key: o.option_key, text: o.option_text, imageUrl: questionImageSrc(o.option_image_url) })),
    correctOptionKey: validAnswerKey(r.question_answers, r.question_options),
    explanation: ans?.explanation_md ?? null,
  };
}

/**
 * IMPORTER-POLISH-B: questionId → its past-paper tag ("PYQ · SSC CGL 2026 · 22 Oct · Shift 2"). question_sources holds what
 * is PUBLISHED: a waiting revision changes it only when it is published (migration 174). A failed read shows no tag.
 */
export async function loadPastPaperTags(questionIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(questionIds.filter(Boolean))];
  const out = new Map<string, string>();
  if (!ids.length) return out;
  try {
    const { data, error } = await createAdminServerSupabaseClient().from("question_sources").select(`question_id, ${SOURCE_TAG_COLUMNS}` as const).eq("source_type", "PYQ").in("question_id", ids);
    if (error) return out;
    for (const r of data ?? []) {
      const tag = sourceTag(r);
      if (tag) out.set(r.question_id, tag);
    }
  } catch {
    /* no tag */
  }
  return out;
}

/** questionId → its CURRENT (published) version snapshot. */
export async function loadCurrentVersions(questionIds: string[]): Promise<Map<string, VersionSnapshot>> {
  const ids = [...new Set(questionIds.filter(Boolean))];
  const out = new Map<string, VersionSnapshot>();
  if (!ids.length) return out;
  try {
    const { data, error } = await createAdminServerSupabaseClient().from("question_versions").select(SELECT).in("question_id", ids).eq("is_current", true);
    if (error) return out;
    for (const r of (data ?? []) as Row[]) out.set(r.question_id, toSnapshot(r));
  } catch {
    /* empty map: no correction is claimed */
  }
  return out;
}

/** versionId → snapshot (any lifecycle; e.g. the superseded version a student answered). */
export async function loadVersionSnapshots(versionIds: string[]): Promise<Map<string, VersionSnapshot>> {
  const ids = [...new Set(versionIds.filter(Boolean))];
  const out = new Map<string, VersionSnapshot>();
  if (!ids.length) return out;
  try {
    const { data, error } = await createAdminServerSupabaseClient().from("question_versions").select(SELECT).in("id", ids);
    if (error) return out;
    for (const r of (data ?? []) as Row[]) out.set(r.id, toSnapshot(r));
  } catch {
    /* empty map */
  }
  return out;
}

export interface VersionImages {
  imageUrl: string | null;
  /** option key → image */
  options: Record<string, string>;
}

/**
 * BULK-IMPORT-IMAGES: versionId → its images, for the mistake drills (their stored questions hold text only). Images and
 * nothing else: no text, no answer key, no explanation is read. A failed read shows the drill without images.
 */
export async function loadVersionImages(versionIds: Array<string | null | undefined>): Promise<Map<string, VersionImages>> {
  const ids = [...new Set(versionIds.filter((v): v is string => Boolean(v)))];
  const out = new Map<string, VersionImages>();
  if (!ids.length) return out;
  try {
    const { data, error } = await createAdminServerSupabaseClient().from("question_versions").select("id, question_image_url, question_options(option_key, option_image_url)").in("id", ids);
    if (error) return out;
    for (const r of data ?? []) {
      const options = Object.fromEntries((r.question_options ?? []).flatMap((o) => { const u = questionImageSrc(o.option_image_url); return u ? [[o.option_key, u]] : []; }));
      const imageUrl = questionImageSrc(r.question_image_url);
      if (imageUrl || Object.keys(options).length) out.set(r.id, { imageUrl, options });
    }
  } catch {
    /* empty map */
  }
  return out;
}
