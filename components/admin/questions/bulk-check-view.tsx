import React from "react";
import { Check, CircleAlert, Copy } from "lucide-react";
import { UnderlineText, plainUnderline, underlineParts } from "@/components/questions/underline-text";
import { looksLikeMarker } from "@/lib/admin/image-markers";
import { looksLikeImageLink } from "@/lib/images/question-image";
import type { ImportNote, Problem, ProblemGroup, WhyNote } from "@/lib/admin/check-groups";
import type { CheckFilter } from "@/lib/admin/step3-filter";

/**
 * IMPORTER-STEP3-LAYOUT + STEP3-ALIGN (mockup v4, decision 127) — the parts of the bulk importer's step 3: a question with its
 * options, the "Why" line, the filters and the import bar's sentence. Display only (no hooks, no data, no server call); every
 * text of the CSV is a React text node, never HTML. Gates: scripts/test_importer_step3_layout.cjs, scripts/test_step3_align.cjs.
 */

/** a small action inside a line of text (the bars stay slim); 44 px on a phone */
export const inlineAction = "focus-ring inline-flex min-h-6 items-center gap-1 rounded-badge font-semibold text-link underline-offset-2 hover:underline max-md:min-h-11";

/** "Show them" / "See them": a plain underlined link in a sentence; 44 px on a phone */
const seeLink = "focus-ring rounded-badge font-semibold text-link underline underline-offset-[3px] max-md:-my-3 max-md:inline-flex max-md:min-h-11 max-md:items-center";

interface OptionView {
  key: string;
  text: string;
  picture: boolean;
  /** an image marker whose picture is not added yet */
  waiting: boolean;
}

/** the 4 options of a row, read as the student preview reads them; null = the cell could not be read */
export function rowOptions(row: Record<string, string>): OptionView[] | null {
  let o: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(row.options ?? "");
    if (!parsed || typeof parsed !== "object") return null;
    o = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const type = (row.options_type ?? "").trim().toLowerCase();
  return ["A", "B", "C", "D"].map((key) => {
    const v = o[key];
    if (v && typeof v === "object") {
      const { text, image } = v as { text?: unknown; image?: unknown };
      return { key, text: String(text ?? ""), picture: !!image, waiting: looksLikeMarker(image) };
    }
    const text = String(v ?? "");
    const picture = !!text.trim() && (type === "image" || (type === "mixed" && looksLikeImageLink(text)));
    return { key, text: picture ? "" : text, picture, waiting: picture && looksLikeMarker(text) };
  });
}

/** the question (2 lines until the row is open) and under it its options, the right one green with ✓ */
export function QuestionCell({ row, open }: { row: Record<string, string>; open: boolean }) {
  const options = rowOptions(row);
  const right = (row.correct_answer ?? "").trim().toUpperCase();
  return (
    <>
      <span className={`whitespace-pre-line break-words text-[14px] leading-5 ${open ? "block" : "line-clamp-2"}`} title={open ? undefined : plainUnderline(row.question_text)} data-bulk-question="">
        <UnderlineText text={row.question_text ?? ""} />
      </span>
      {options ? (
        <span className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[13.5px] leading-5 text-fg-secondary" data-bulk-options="">
          {options.map((o) => {
            const on = o.key === right;
            return (
              <span key={o.key} className={`inline-flex min-w-0 items-center gap-1 ${open ? "" : "max-w-[18rem]"} ${on ? "font-semibold text-success-800" : ""}`} data-option={o.key} data-right={on ? "" : undefined}>
                <span className={open ? "whitespace-pre-line break-words" : "truncate"}>
                  {o.key} {o.text ? <UnderlineText text={o.text} /> : null}
                  {o.picture ? `${o.text ? " + " : ""}${o.waiting ? "no picture yet" : "picture"}` : o.text ? null : "(empty)"}
                </span>
                {on && (
                  <>
                    <Check aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="sr-only">(correct answer)</span>
                  </>
                )}
              </span>
            );
          })}
        </span>
      ) : (
        <span className="mt-1 block text-[13.5px] leading-5 text-danger-700">The options could not be read.</span>
      )}
    </>
  );
}

/** "Underlined: implicit" — an underline is easily lost between the paper and the AI, so the open row repeats it */
export function UnderlineNote({ text }: { text: string }) {
  const words = underlineParts(text).filter((p) => p.u);
  if (words.length === 0) return null;
  return (
    <p data-bulk-underlined="">
      Underlined:{" "}
      {words.map((w, i) => (
        <React.Fragment key={i}>
          {i > 0 ? ", " : ""}
          <u className="decoration-2 underline-offset-2">{w.text}</u>
        </React.Fragment>
      ))}{" "}
      — check it against the paper.
    </p>
  );
}

const FILTERS = [
  ["all", "All", null],
  ["problems", "Problems", CircleAlert],
  ["duplicates", "Duplicates", Copy],
] as const;

/** the round filters: "All 39", the others as icon + count; their full name is said to a screen reader and in the tooltip */
export function FilterPills({ filter, counts, onPick }: { filter: CheckFilter; counts: Record<CheckFilter, number>; onPick: (k: CheckFilter) => void }) {
  return (
    <>
      {FILTERS.map(([k, name, Icon]) => {
        const on = filter === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            aria-label={`${name} ${counts[k]}`}
            title={name}
            onClick={() => onPick(k)}
            className={`focus-ring inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 text-[14px] max-md:min-h-11 ${on ? "border-primary-700 bg-primary-50 font-semibold text-primary-800" : "border-line bg-surface text-fg hover:border-primary-200"}`}
            data-filter={k}
          >
            {Icon ? <Icon aria-hidden="true" className={`size-[18px] ${k === "problems" ? "text-danger-700" : ""}`} /> : name}
            <span className="tabular-nums">{counts[k]}</span>
          </button>
        );
      })}
    </>
  );
}

/** the Status cell's words for a row to fix: its first cause, and how many more ("No explanation +1"); IMPORTER-FIXPACK (F11):
 *  a duplicate is always named too ("No explanation · Already in bank") */
export function statusWords(problems: ReadonlyArray<Problem>): string {
  const tags = [...new Set(problems.filter((p) => p.kind === "problem").map((p) => p.tag))];
  const dup = problems.find((p) => p.kind === "duplicate")?.tag;
  const words = tags.length === 0 ? "To fix" : `${tags[0]}${tags.length > 1 ? ` +${tags.length - 1}` : ""}`;
  return dup ? `${words} · ${dup}` : words;
}

/** "Why: all 39 rows have no explanation (at least 40 characters needed). Show them" */
export function WhyLine({ note, onShow, onMore }: { note: WhyNote; onShow: (g: ProblemGroup) => void; onMore: () => void }) {
  return (
    <p className="text-[14px] leading-5 text-fg" data-bulk-why="">
      <b className="font-semibold text-danger-700">Why:</b>
      {note.parts.map((p, i) => (
        <span key={p.group.key} className={i > 0 ? "ml-2" : undefined} data-bulk-cause={p.group.key}>
          {" "}
          {p.text}{" "}
          <button type="button" onClick={() => onShow(p.group)} className={seeLink} aria-label={`Show ${p.group.rows.length === 1 ? "it" : "them"}: ${p.group.what}`}>
            Show {p.group.rows.length === 1 ? "it" : "them"}
          </button>
        </span>
      ))}
      {note.more > 0 && (
        <>
          {" "}
          <button type="button" onClick={onMore} className={seeLink}>
            +{note.more} more
          </button>
        </>
      )}
    </p>
  );
}

/** every reason for a skipped row, each with its own link to its rows; at most 3, then "+n more" */
export function ProblemLinks({ note, onSee, onMore }: { note: ImportNote; onSee: (g: ProblemGroup) => void; onMore: () => void }) {
  return (
    <>
      {note.parts.map((p, i) => (
        <span key={p.group.key} data-bulk-problem={p.group.key}>
          {i > 0 && <span aria-hidden="true"> ·</span>} {p.text}{" "}
          <button type="button" onClick={() => onSee(p.group)} className={seeLink} aria-label={`${p.link}: ${p.group.what}`}>
            {p.link}
          </button>
        </span>
      ))}
      {note.more > 0 && (
        <>
          {" "}
          <button type="button" onClick={onMore} className={seeLink}>
            +{note.more} more
          </button>
        </>
      )}
    </>
  );
}

/** the import bar's sentence: what imports, what is skipped and why */
export function ImportBarNote({ note, onSee, onMore }: { note: ImportNote; onSee: (g: ProblemGroup) => void; onMore: () => void }) {
  return (
    <span className="block text-[15px] font-semibold leading-5 text-fg" data-bulk-import-note={note.blocked ? "blocked" : "ready"}>
      {note.lead}
      <ProblemLinks note={note} onSee={onSee} onMore={onMore} />
    </span>
  );
}
