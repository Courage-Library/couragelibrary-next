/**
 * PASSAGE-GROUPS P2a — the passage of a set, as the mock player, the result and the Mistake Vault receive it.
 *
 * Rule P3-05 (PAY1-B2B): a student payload carries no internal id. A set is named by an OPAQUE group ordinal ("p1", "p2" …,
 * in question order), never by its passage_version_id / passage_id. The text is sent ONCE per set (the `passages` map);
 * each question carries only { group, position, count }.
 *
 * The text read is the passage version the question version points at (the version the mock pinned), never "current".
 * Pure module: no imports, safe in server and client code.
 */

export type PassageKind = "reading" | "cloze";

/** one set's passage, as sent once per session / result */
export interface PassageInfo {
  kind: PassageKind;
  title: string | null;
  text: string;
}

/** a question's place in its set: group = the opaque ordinal key of `passages`; position 1..count inside this paper */
export interface QuestionPassageRef {
  group: string;
  position: number;
  count: number;
}

/** the embedded row shape the service-role selects return (question_versions → passage_versions → passages) */
export interface PassageEmbedRow {
  passage_version_id?: string | null;
  passage_position?: number | null;
  passage_versions?: {
    title?: string | null;
    passage_text?: string | null;
    passages?: { kind?: string | null } | null;
  } | null;
}

/**
 * Group the questions of one paper (already in question order) by their passage version.
 * Returns the passages map (group → text) and, per input index, the question's ref (null = a single question).
 * A set member whose passage could not be read is treated as a single (the text is missing, never invented).
 */
export function groupPassages(rows: ReadonlyArray<PassageEmbedRow | null | undefined>): {
  passages: Record<string, PassageInfo>;
  refs: Array<QuestionPassageRef | null>;
} {
  const groupOf = new Map<string, string>();
  const passages: Record<string, PassageInfo> = {};
  const counts = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const r of rows) {
    const pv = r?.passage_version_id;
    const text = r?.passage_versions?.passage_text;
    if (!pv || !text) continue;
    if (!groupOf.has(pv)) {
      const g = `p${groupOf.size + 1}`;
      groupOf.set(pv, g);
      const kind = r?.passage_versions?.passages?.kind === "cloze" ? "cloze" : "reading";
      passages[g] = { kind, title: r?.passage_versions?.title ?? null, text };
    }
    counts.set(pv, (counts.get(pv) ?? 0) + 1);
  }
  const refs = rows.map((r) => {
    const pv = r?.passage_version_id;
    if (!pv || !groupOf.has(pv)) return null;
    const n = (seen.get(pv) ?? 0) + 1;
    seen.set(pv, n);
    return { group: groupOf.get(pv) as string, position: n, count: counts.get(pv) ?? n };
  });
  return { passages, refs };
}

/** the question numbers (1-based display orders) that use a group, as "18–22" (or "18" for one) */
export function passageRangeLabel(orders: number[]): string {
  if (!orders.length) return "";
  const lo = Math.min(...orders);
  const hi = Math.max(...orders);
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

/** the select fragment every passage-aware question_versions embed adds (service-role reads only) */
export const PASSAGE_EMBED_SELECT = "passage_version_id, passage_position, passage_versions(title, passage_text, passages(kind))";
