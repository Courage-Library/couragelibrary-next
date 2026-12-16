import React from "react";

/**
 * UNDERLINE-RENDER — the ONE place that shows the [[u]]word[[/u]] marks of a question, an option or an explanation as an
 * underline. Every student screen and admin view uses it. Everything is a React text node: the text is never read as HTML.
 * A mark without its pair, and marks inside marks, stay as typed, so a mistake is seen. Server-safe (no hooks).
 */
const MARKS = /\[\[(\/?)u\]\]/g;
/** a mark the server cut in the middle: "…[[/u" at the end of a shortened text, with or without its "…" */
const HALF_MARK = /\[\[\/?(?:u\]?)?(?=…?$)/;

export interface UnderlineOptions {
  /** the text was shortened before it came here: a mark that lost its pair is left out, not shown */
  cut?: boolean;
}

/** the text in pieces; `u` = between the marks */
export function underlineParts(text: string, { cut = false }: UnderlineOptions = {}): Array<{ text: string; u: boolean }> {
  const marks = [...text.matchAll(MARKS)].map((m) => ({ at: m.index, end: m.index + m[0].length, close: m[1] === "/" }));
  // each opening mark → its own closing mark
  const pairOf = new Map<number, number>();
  const open: number[] = [];
  marks.forEach((m, i) => {
    if (!m.close) open.push(i);
    else if (open.length > 0) pairOf.set(open.pop() as number, i);
  });

  const out: Array<{ text: string; u: boolean }> = [];
  const plain = (from: number, to: number) => {
    const raw = text.slice(from, to);
    const t = cut ? (to === text.length ? raw.replace(HALF_MARK, "") : raw).replace(MARKS, "") : raw;
    if (t) out.push({ text: t, u: false });
  };
  let at = 0;
  for (let i = 0; i < marks.length; i++) {
    const j = pairOf.get(i);
    if (j === undefined) continue;
    // marks inside this pair: the whole stretch stays plain
    if (j === i + 1) {
      plain(at, marks[i].at);
      if (marks[j].at > marks[i].end) out.push({ text: text.slice(marks[i].end, marks[j].at), u: true });
      at = marks[j].end;
    }
    i = j;
  }
  plain(at, text.length);
  return out;
}

/** the same text without its marks, for a place that holds only text: a tooltip, a screen-reader name, a search label */
export function plainUnderline(text: string | null | undefined, options?: UnderlineOptions): string {
  return underlineParts(text ?? "", options)
    .map((p) => p.text)
    .join("");
}

export function UnderlineText({ text, cut }: { text: string | null | undefined } & UnderlineOptions) {
  return (
    <>
      {underlineParts(text ?? "", { cut }).map((p, i) =>
        p.u ? (
          <u key={i} className="decoration-2 underline-offset-2">
            {p.text}
          </u>
        ) : (
          <React.Fragment key={i}>{p.text}</React.Fragment>
        ),
      )}
    </>
  );
}
