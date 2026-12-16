import React from "react";

/**
 * IMPORTER-STEP3-LAYOUT — the [[u]]word[[/u]] marks of a question text, shown as an underline. Everything is a React text
 * node: the text is never read as HTML. A mark without its pair stays as typed, so a mistake is seen. Server-safe (no hooks).
 */
const MARK = /\[\[u\]\]([\s\S]*?)\[\[\/u\]\]/g;

/** the text in pieces; `u` = between the marks */
export function underlineParts(text: string): Array<{ text: string; u: boolean }> {
  const out: Array<{ text: string; u: boolean }> = [];
  let at = 0;
  for (const m of text.matchAll(MARK)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), u: false });
    if (m[1]) out.push({ text: m[1], u: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), u: false });
  return out;
}

export function UnderlineText({ text }: { text: string }) {
  return (
    <>
      {underlineParts(text).map((p, i) =>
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
