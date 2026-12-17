/**
 * KNOWLEDGE-SANITIZER-PERF: "where is the next `needle` at or after `from`?", for a scan that moves left to right.
 *
 * A pattern like `\[[^\]]+\]` searches for its closing bracket again from every opening one, so a text of only "[" costs
 * length × length. This remembers the last answer: while `from` has not passed it, it is still the answer, and "none" stays
 * "none". One finder per text and needle; `from` must never go backwards. Returns -1 when there is none.
 */
export function nextIndexFinder(text: string, needle: string): (from: number) => number {
  let found: number | null = null;
  return (from) => {
    if (found === -1 || (found !== null && found >= from)) return found;
    found = text.indexOf(needle, from);
    return found;
  };
}
