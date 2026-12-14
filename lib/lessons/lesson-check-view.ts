/**
 * ADMIN-UX-9 (lesson editor, approved design, decision 145) — pure helpers for the editor's check results. No React, no env.
 *   - describeProblem: a validator error (lib/lessons/blocks.ts, unchanged) in plain words, pointing to a block and a line
 *   - lessonWarnings: the TWO non-blocking warnings — "the first heading repeats the title", "a table column is empty".
 *     They are advice only: they never stop Check, Save draft or Publish, and they never change the lesson (decision 100).
 *   - editorStep: which step the editor is at, and so which ONE main button it shows
 */
import type { BlockError, LessonBlock, LessonMeta } from "./blocks";

export interface Problem {
  where: string;
  message: string;
  /** 1-based line in the editor text, when it can be found */
  line: number | null;
}

export interface LessonWarning {
  code: "TITLE_REPEATED" | "EMPTY_TABLE_COLUMN";
  where: string;
  message: string;
  line: number | null;
}

const lineAt = (text: string, index: number) => (index < 0 ? null : text.slice(0, index).split("\n").length);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The line of a block in the editor text: where its "id" is written (block ids are unique per lesson). */
export function lineOfBlock(text: string, blockId: unknown): number | null {
  if (typeof blockId !== "string" || !blockId) return null;
  const m = new RegExp(`"id"\\s*:\\s*"${esc(blockId)}"`).exec(text);
  return m ? lineAt(text, m.index) : null;
}

/** The line of a JSON syntax error, from the engine's message ("line 5 column 3" or "at position 123"). */
export function jsonErrorLine(text: string, errorMessage: string): number | null {
  const lc = /line (\d+) column \d+/i.exec(errorMessage);
  if (lc) return Number(lc[1]);
  const pos = /position (\d+)/i.exec(errorMessage);
  return pos ? lineAt(text, Number(pos[1])) : null;
}

const FIELD: Record<string, string> = {
  text: "text", level: "level", items: "list items", ordered: "numbered or not", latex: "formula", reading: "formula reading",
  name: "name", caption: "caption", headers: "column headings", rows: "rows", alt: "image description", asset_id: "image",
  node_id: "topic link", mode: "practice mode", label: "label", prompt: "question", options: "options", correct: "correct answer",
  feedback: "feedback", bullets: "bullet points", formulas: "formulas", speed_rules: "speed rules", points: "points", why: "why",
  variant: "callout kind", kind: "kind", title: "title", summary: "summary", estimated_minutes: "minutes", seo: "SEO",
  meta_title: "SEO title", meta_description: "SEO description", focus_keywords: "SEO keywords", id: "block id", type: "block type",
  steps: "steps", question: "question", answer: "answer",
};

/** ".rows[2].1" → "row 3, column 2"; ".options[1].text" → "option 2 › text" */
function humanRest(rest: string): string {
  const parts: string[] = [];
  const re = /\.([a-z_]+)(?:\[(\d+)\])?|\.(\d+)/gi;
  for (let m = re.exec(rest); m; m = re.exec(rest)) {
    if (m[3] !== undefined) parts.push(`column ${Number(m[3]) + 1}`);
    else if (m[2] !== undefined) {
      const f = m[1];
      const single = f === "rows" ? "row" : f === "items" ? "item" : f === "options" ? "option" : f === "headers" ? "column heading" : f === "steps" ? "step" : f === "bullets" ? "bullet" : f === "points" ? "point" : FIELD[f] ?? f;
      parts.push(`${single} ${Number(m[2]) + 1}`);
    } else parts.push(FIELD[m[1]] ?? m[1].replace(/_/g, " "));
  }
  return parts.join(", ");
}

/** A validator error in plain words, with where it is. */
export function describeProblem(e: BlockError, text: string, blocks: unknown): Problem {
  if (e.path === "$" && e.code === "JSON") return { where: "The lesson text", message: "This is not valid JSON. Look for a missing comma, quote or bracket.", line: null };
  if (e.path.startsWith("$.meta")) {
    const rest = humanRest(e.path.slice("$.meta".length));
    const m = /"meta"\s*:/.exec(text);
    return { where: rest ? `Lesson details › ${rest}` : "Lesson details", message: e.message, line: m ? lineAt(text, m.index) : null };
  }
  const b = /^\$\.blocks\[(\d+)\](.*)$/.exec(e.path);
  if (b) {
    const i = Number(b[1]);
    const block = Array.isArray(blocks) ? (blocks[i] as { id?: unknown; type?: unknown } | undefined) : undefined;
    const type = block && typeof block.type === "string" ? block.type.replace(/_/g, " ") : "block";
    const id = block && typeof block.id === "string" ? ` “${block.id}”` : "";
    const rest = humanRest(b[2]);
    return { where: `Block ${i + 1} (${type}${id})${rest ? ` › ${rest}` : ""}`, message: e.message, line: lineOfBlock(text, block?.id) };
  }
  return { where: e.path === "$.blocks" ? "The blocks" : "The lesson", message: e.message, line: null };
}

/** lower case, no **bold** / *italic* / `code` marks, single spaces, no trailing punctuation */
export function plainTitle(s: string): string {
  return s
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s.:;!?–—-]+$/, "")
    .toLowerCase();
}

/** The two non-blocking warnings (advice only; never a reason to refuse anything). */
export function lessonWarnings(meta: LessonMeta, blocks: LessonBlock[], text: string): LessonWarning[] {
  const out: LessonWarning[] = [];
  const first = blocks.findIndex((x) => x.type === "heading");
  if (first >= 0) {
    const h = blocks[first] as Extract<LessonBlock, { type: "heading" }>;
    if (plainTitle(h.text) !== "" && plainTitle(h.text) === plainTitle(meta.title)) {
      out.push({
        code: "TITLE_REPEATED",
        where: `Block ${first + 1} (heading “${h.id}”)`,
        message: "The first heading repeats the title, so students see it twice. Consider a different first heading.",
        line: lineOfBlock(text, h.id),
      });
    }
  }
  blocks.forEach((x, i) => {
    if (x.type !== "table") return;
    x.headers.forEach((head, j) => {
      if (x.rows.length && x.rows.every((r) => typeof r[j] !== "string" || r[j].trim() === "")) {
        out.push({
          code: "EMPTY_TABLE_COLUMN",
          where: `Block ${i + 1} (table “${x.id}”)`,
          message: `A table column is empty: “${head}” has no text in any row.`,
          line: lineOfBlock(text, x.id),
        });
      }
    });
  });
  return out;
}

/**
 * The editor's step (Published vN → Editing → Checked → Published vN+1) and its ONE main button:
 *   start   (nothing changed; the published lesson, or no lesson yet) → Check
 *   editing (changed, not checked or the check failed)                → Check
 *   checked (changed, and this exact text passed the check)          → Save draft
 *   ready   (a saved draft, nothing changed since)                    → Publish vN+1…
 * The save / publish rules are the existing ones: Save checks first; only the SAVED draft is published.
 */
export type EditorStep = "start" | "editing" | "checked" | "ready";
export function editorStep(s: { dirty: boolean; checkedOk: boolean; source: "DRAFT" | "PUBLISHED" | "NONE"; hasVersion: boolean }): EditorStep {
  if (s.dirty) return s.checkedOk ? "checked" : "editing";
  return s.source === "DRAFT" && s.hasVersion ? "ready" : "start";
}

export const MAIN_BUTTON: Record<EditorStep, "check" | "save" | "publish"> = { start: "check", editing: "check", checked: "save", ready: "publish" };

/** The text compared for "changed": key order and spacing do not count (the database may reorder keys). */
export function canonicalJson(text: string): string {
  try {
    const sort = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v;
    return JSON.stringify(sort(JSON.parse(text)));
  } catch {
    return `\u0000${text}`;
  }
}
